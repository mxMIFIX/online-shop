import {
    ConflictException, HttpException, Injectable, Logger, OnModuleDestroy,
    UnauthorizedException, UnprocessableEntityException,
} from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { sign, verify, type JwtPayload } from 'jsonwebtoken';
import { DataSource } from 'typeorm';
import type { Request, Response } from 'express';
import { hashPassword, matches } from './password';
import type { AccountDto, AuthResultDto, CredentialsDto } from '../../../shared/dto';

function digest(value: string) {
    return createHash('sha256').update(value).digest('hex');
}

function cookie(req: Request) {
    return req.headers.cookie?.match(/(?:^|;\s*)star_refresh=([a-f0-9]{64})(?:;|$)/)?.[1];
}

const settings = {
    httpOnly: true, sameSite: 'strict' as const,
    secure: process.env.COOKIE_SECURE === 'true', path: '/v1/auth',
};

function credentials(body: unknown, minimum = 12): CredentialsDto {
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
        Object.keys(body).length !== 2 || !('email' in body) || !('password' in body) ||
        typeof body.email !== 'string' || typeof body.password !== 'string') {
        throw new UnprocessableEntityException('Expected email and password');
    }
    const email = body.email.trim().toLowerCase();
    if (email.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
        email.includes('\0') || body.password.length < minimum || body.password.length > 128) {
        throw new UnprocessableEntityException('Invalid email or password length');
    }
    return { email, password: body.password };
}

@Injectable()
export class AccessService implements OnModuleDestroy {
    private readonly key = process.env.JWT_SECRET ?? '';
    private readonly timer: NodeJS.Timeout;

    constructor(private readonly db: DataSource) {
        if (this.key.length < 32) throw new Error('JWT_SECRET must contain at least 32 characters');
        this.timer = setInterval(() => {
            void this.cleanup().catch(() => Logger.error('Session cleanup failed', 'AccessService'));
        }, 60000);
        this.timer.unref();
    }

    onModuleDestroy() {
        clearInterval(this.timer);
    }

    private async cleanup() {
        await this.db.query('DELETE FROM ws_tickets WHERE expires_at <= now()');
        await this.db.query('DELETE FROM web_sessions WHERE expires_at <= now()');
        await this.db.query('DELETE FROM login_limits WHERE reset_at <= now()');
    }

    async register(input: unknown): Promise<AccountDto> {
        const { email, password } = credentials(input);
        const [user] = await this.db.query(`
            INSERT INTO users(email, password_hash, role) VALUES ($1, $2, 'customer')
            ON CONFLICT DO NOTHING RETURNING id, email, role
        `, [email, await hashPassword(password)]);
        if (!user) throw new ConflictException('Account already exists');
        return user;
    }

    async login(input: unknown, res: Response): Promise<AuthResultDto> {
        const { email, password } = credentials(input, 1);
        const [limit] = await this.db.query(`
            INSERT INTO login_limits AS l (email, attempts, reset_at)
            VALUES ($1, 1, now() + interval '1 minute')
            ON CONFLICT (email) DO UPDATE SET
                attempts = CASE WHEN l.reset_at <= now() THEN 1 ELSE least(l.attempts + 1, 6) END,
                reset_at = CASE WHEN l.reset_at <= now() THEN now() + interval '1 minute' ELSE l.reset_at END
            RETURNING attempts, greatest(1, ceil(extract(epoch FROM reset_at - now()))) AS seconds
        `, [email]);
        if (limit.attempts > 5) {
            res.setHeader('Retry-After', String(limit.seconds));
            throw new HttpException('Too many login attempts', 429);
        }

        const [row] = await this.db.query(
            'SELECT id, email, role, password_hash FROM users WHERE lower(email) = $1', [email],
        );
        if (!(await matches(password, row?.password_hash))) {
            throw new UnauthorizedException('Invalid credentials');
        }
        const user: AccountDto = { id: row.id, email: row.email, role: row.role };
        const sid = randomUUID();
        const secret = randomBytes(32).toString('hex');
        const until = Math.floor(Date.now() / 1000) + 604800;
        await this.db.transaction(async manager => {
            await manager.query('DELETE FROM login_limits WHERE email = $1', [email]);
            await manager.query(
                'INSERT INTO web_sessions(id, user_id, expires_at, refresh_hash) VALUES ($1,$2,to_timestamp($3),$4)',
                [sid, user.id, until, digest(secret)],
            );
        });
        res.cookie('star_refresh', secret, { ...settings, expires: new Date(until * 1000) });
        return this.issue(user, sid, until);
    }

    private issue(user: AccountDto, sid: string, until: number): AuthResultDto {
        const exp = Math.min(until, Math.floor(Date.now() / 1000) + 1800);
        const token = sign({ exp }, this.key, {
            subject: user.id, jwtid: sid, algorithm: 'HS256',
            issuer: 'starstore', audience: 'starstore-web',
        });
        return { access_token: token, expires_at: new Date(exp * 1000).toISOString(), user };
    }

    async identify(header?: string) {
        if (!header?.startsWith('Bearer ')) throw new UnauthorizedException();
        let claims: JwtPayload | string;
        try {
            claims = verify(header.slice(7), this.key, {
                algorithms: ['HS256'], issuer: 'starstore', audience: 'starstore-web',
            });
        } catch {
            throw new UnauthorizedException();
        }
        if (typeof claims !== 'object' || !claims.sub || !claims.jti || !claims.exp) {
            throw new UnauthorizedException();
        }
        const [user] = await this.db.query(`
            SELECT u.id, u.email, u.role FROM web_sessions s
            JOIN users u ON u.id = s.user_id
            WHERE s.id = $1 AND s.user_id = $2 AND s.expires_at > now()
        `, [claims.jti, claims.sub]);
        if (!user) throw new UnauthorizedException();
        return { user: user as AccountDto, sid: claims.jti as string };
    }

    async refresh(req: Request) {
        const secret = cookie(req);
        if (!secret) throw new UnauthorizedException();
        const [row] = await this.db.query(`
            SELECT s.id AS sid, u.id, u.email, u.role, floor(extract(epoch FROM s.expires_at)) AS until
            FROM web_sessions s JOIN users u ON s.user_id = u.id
            WHERE s.refresh_hash = $1 AND s.expires_at > now() + interval '1 second'
        `, [digest(secret)]);
        if (!row) throw new UnauthorizedException();
        return this.issue({ id: row.id, email: row.email, role: row.role }, row.sid, Number(row.until));
    }

    async ticket(sid: string) {
        const ticket = randomBytes(32).toString('hex');
        const [row] = await this.db.query(`
            INSERT INTO ws_tickets(ticket_hash, session_id, expires_at)
            SELECT $1, id, least(expires_at, clock_timestamp() + interval '30 seconds')
            FROM web_sessions WHERE id = $2 AND expires_at > clock_timestamp()
            RETURNING expires_at
        `, [digest(ticket), sid]);
        if (!row) throw new UnauthorizedException();
        return { ticket, expires_at: row.expires_at };
    }

    async head(id: string) {
        const [row] = await this.db.query('SELECT notification_position AS head FROM users WHERE id = $1', [id]);
        if (!row) throw new UnauthorizedException();
        return { head: Number(row.head), position: Number(row.head) };
    }

    async history(id: string, after: unknown, through: unknown) {
        function cursor(input: unknown, fallback: number) {
            if (input === undefined) return fallback;
            if (typeof input !== 'string' || !/^(0|[1-9][0-9]{0,15})$/.test(input) ||
                !Number.isSafeInteger(Number(input))) throw new UnprocessableEntityException('Invalid position');
            return Number(input);
        }
        const start = cursor(after, 0);
        const end = cursor(through, Number.MAX_SAFE_INTEGER);
        if (start > end) throw new UnprocessableEntityException('Invalid range');
        const rows = await this.db.query(`
            SELECT id, operation_id, message, created_at, position::float8 AS position
            FROM notifications WHERE user_id = $1 AND position > $2 AND position <= $3
            ORDER BY notifications.position LIMIT 51
        `, [id, start, end]);
        return { items: rows.slice(0, 50), has_more: rows.length > 50 };
    }

    async logout(sid: string, req: Request, res: Response) {
        const secret = cookie(req);
        const [row] = await this.db.query(`
            WITH revoked AS (DELETE FROM web_sessions WHERE id = $1 RETURNING id, refresh_hash)
            SELECT pg_notify('web_logout', id::text), refresh_hash FROM revoked
        `, [sid]);
        if (secret && row?.refresh_hash === digest(secret)) res.clearCookie('star_refresh', settings);
    }
}
