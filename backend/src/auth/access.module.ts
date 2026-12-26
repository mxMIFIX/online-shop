import {
    Body, ConflictException, CanActivate, Controller, createParamDecorator, ExecutionContext, ForbiddenException,
    Get, Header, HttpCode, Injectable, Module, NotFoundException, Param, ParseUUIDPipe,
    Post, Query, Req, Res, SetMetadata, UnauthorizedException, UnprocessableEntityException,
} from '@nestjs/common';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { randomBytes } from 'node:crypto';
import { DataSource } from 'typeorm';
import type { Request, Response } from 'express';
import type { AccountDto, StaffProductDto } from '../../../shared/dto';
import { AccessService } from './access.service';

type WebRequest = Request & { account: AccountDto; sid: string };

export const CurrentUserId = createParamDecorator(
    (_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<WebRequest>().account.id,
);

@Injectable()
class AccessGuard implements CanActivate {
    constructor(private readonly auth: AccessService, private readonly reflector: Reflector) {}

    async canActivate(context: ExecutionContext) {
        const req = context.switchToHttp().getRequest<WebRequest>();
        if (req.headers['x-user-id'] !== undefined) throw new UnauthorizedException();
        if (this.reflector.getAllAndOverride<boolean>('publicWeb', [
            context.getHandler(), context.getClass(),
        ])) return true;

        const { user, sid } = await this.auth.identify(req.headers.authorization);
        req.account = user;
        req.sid = sid;
        if (this.reflector.get<boolean>('staffOnly', context.getClass()) && user.role !== 'manager') {
            throw new ForbiddenException('Manager access required');
        }
        return true;
    }
}

@Controller('v1')
class AccessController {
    constructor(private readonly auth: AccessService) {}

    @Post('auth/register')
    @SetMetadata('publicWeb', true)
    register(@Body() body: unknown) {
        return this.auth.register(body);
    }

    @Post('auth/login')
    @SetMetadata('publicWeb', true)
    @HttpCode(200)
    @Header('Cache-Control', 'no-store')
    login(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
        return this.auth.login(body, res);
    }

    @Post('auth/refresh')
    @SetMetadata('publicWeb', true)
    @HttpCode(200)
    @Header('Cache-Control', 'no-store')
    refresh(@Req() req: Request) {
        if (!req.get('Origin') || req.get('Sec-Fetch-Site') === 'cross-site') {
            throw new ForbiddenException('Trusted browser origin required');
        }
        return this.auth.refresh(req);
    }

    @Post('ws-tickets')
    @Header('Cache-Control', 'no-store')
    ticket(@Req() req: WebRequest) {
        return this.auth.ticket(req.sid);
    }

    @Get('me/notifications/head')
    @Header('Cache-Control', 'private, no-store')
    head(@Req() req: WebRequest) {
        return this.auth.head(req.account.id);
    }

    @Get('me/notifications')
    @Header('Cache-Control', 'private, no-store')
    history(@Req() req: WebRequest, @Query('after') after?: string, @Query('through') through?: string) {
        return this.auth.history(req.account.id, after, through);
    }

    @Get('me')
    @Header('Cache-Control', 'private, no-store')
    me(@Req() req: WebRequest) {
        return req.account;
    }

    @Post('auth/logout')
    @HttpCode(204)
    async logout(@Req() req: WebRequest, @Res({ passthrough: true }) res: Response) {
        await this.auth.logout(req.sid, req, res);
    }
}

@Controller('v1')
@SetMetadata('staffOnly', true)
class StaffController {
    constructor(private readonly db: DataSource) {}

    @Get('staff/dispatch')
    @Header('Cache-Control', 'private, no-store')
    dispatch() {
        return this.db.query(`
            SELECT id, total_minor::text, created_at FROM shop_orders
            WHERE status='paid' ORDER BY created_at, id LIMIT 50
        `);
    }

    @Post('staff/orders/:id/ship')
    @HttpCode(200)
    @Header('Cache-Control', 'no-store')
    async ship(
        @Param('id', new ParseUUIDPipe({ errorHttpStatusCode: 422 })) id: string,
        @Body() body: unknown,
        @Res({ passthrough: true }) res: Response,
    ) {
        if (body != null && (typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length)) {
            throw new UnprocessableEntityException('This operation accepts no fields');
        }
        return this.db.transaction(async tx => {
            const [order] = await tx.query(
                'SELECT id, status, version, user_id FROM shop_orders WHERE id=$1 FOR UPDATE', [id],
            );
            if (!order) throw new NotFoundException('Order not found');
            if (order.status === 'shipped') return { id, status: order.status, version: order.version };
            if (order.status !== 'paid') throw new ConflictException('Payment required');
            const [updated] = await tx.query(`
                WITH changed AS (
                    UPDATE shop_orders SET status='shipped', version=version+1
                    WHERE id=$1 AND status='paid' RETURNING id, status, version
                ) SELECT * FROM changed
            `, [id]);
            const trace = res.locals.traceId || randomBytes(16).toString('hex');
            await tx.query(`
                INSERT INTO outbox_events(event_type,order_id,entity_version,traceparent)
                VALUES ('order.shipped',$1,$2,$3)
            `, [id, updated.version, '00-' + trace + '-' + randomBytes(8).toString('hex') + '-01']);
            await tx.query(`
                INSERT INTO notifications(user_id,shipped_order_id,message) VALUES ($1,$2,$3)
            `, [order.user_id, id, 'Замовлення №' + id.slice(0, 8).toUpperCase() + ' відправлено']);
            return updated;
        });
    }

    @Get('staff/products')
    @Header('Cache-Control', 'private, no-store')
    products(): Promise<StaffProductDto[]> {
        return this.db.query('SELECT id, title, on_sale FROM products WHERE parent_id IS NULL ORDER BY title, id');
    }

    @Post('products/:id/close')
    @HttpCode(200)
    close(@Param('id', new ParseUUIDPipe({ errorHttpStatusCode: 422 })) id: string, @Body() body: unknown) {
        return this.availability(id, false, body);
    }

    @Post('products/:id/reopen')
    @HttpCode(200)
    reopen(@Param('id', new ParseUUIDPipe({ errorHttpStatusCode: 422 })) id: string, @Body() body: unknown) {
        return this.availability(id, true, body);
    }

    private async availability(id: string, active: boolean, body: unknown): Promise<StaffProductDto> {
        if (body != null && (typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length)) {
            throw new UnprocessableEntityException('This operation accepts no fields');
        }
        const rows = await this.db.query(
            'WITH updated AS (UPDATE products SET on_sale = $1 WHERE id = $2 AND parent_id IS NULL RETURNING id, title, on_sale) SELECT * FROM updated',
            [active, id],
        );
        if (!rows.length) throw new NotFoundException('Product not found');
        return rows[0];
    }
}

@Module({
    controllers: [AccessController, StaffController],
    providers: [AccessService, { provide: APP_GUARD, useClass: AccessGuard }],
})
export class AccessModule {}
