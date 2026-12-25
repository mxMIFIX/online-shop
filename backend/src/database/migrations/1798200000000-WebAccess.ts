import { MigrationInterface, QueryRunner } from 'typeorm';
import { hashPassword } from '../../auth/password';

export class WebAccess1798200000000 implements MigrationInterface {
    async up(q: QueryRunner): Promise<void> {
        await q.query('ALTER TABLE users ADD COLUMN password_hash text');
        await q.query('CREATE UNIQUE INDEX users_email_lower_idx ON users (lower(email))');
        await q.query(`
            CREATE TABLE web_sessions (
                id uuid PRIMARY KEY,
                user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                expires_at timestamptz NOT NULL
            )
        `);
        await q.query('CREATE INDEX web_session_expiry ON web_sessions(expires_at)');
        await q.query(`
            CREATE TABLE login_limits (
                email varchar(120) PRIMARY KEY,
                attempts integer NOT NULL,
                reset_at timestamptz NOT NULL
            )
        `);
        await q.query('CREATE INDEX login_limit_expiry ON login_limits(reset_at)');
        for (const [i, name] of ['BUYER1', 'BUYER2', 'MANAGER'].entries()) {
            const password = process.env[name + '_PASSWORD'];
            if (!password || password.length < 12 || password.length > 128) {
                throw new Error('Set ' + name + '_PASSWORD (12 to 128 characters)');
            }
            const rows = await q.query(`WITH changed AS (
                UPDATE users SET password_hash = $1 WHERE id = $2 AND email = $3 RETURNING id
            ) SELECT id FROM changed`, [
                await hashPassword(password),
                '00000000-0000-4000-8000-00000000000' + (i + 1),
                name.toLowerCase() + '@example.com',
            ]);
            if (rows.length !== 1) throw new Error('Missing seed account: ' + name);
        }
    }

    async down(q: QueryRunner): Promise<void> {
        await q.query('DROP TABLE login_limits, web_sessions');
        await q.query('DROP INDEX users_email_lower_idx');
        await q.query('ALTER TABLE users DROP COLUMN password_hash');
    }
}
