import {
    Body, ConflictException, Controller, Get, Headers, HttpCode, NotFoundException,
    Param, Post, Res, UnprocessableEntityException,
} from '@nestjs/common';
import { randomBytes, randomUUID } from 'node:crypto';
import type { Response } from 'express';
import { DataSource } from 'typeorm';
import { CurrentUserId } from '../auth/access.module';
import { OutboxEvent, PaymentOperation } from '../database/entities/payment.entity';
import { isUuid } from './order.validation';

@Controller('v1')
export class PaymentsController {
    constructor(private readonly db: DataSource) {}

    @Post('orders/:id/payments')
    @HttpCode(202)
    async pay(
        @CurrentUserId() user: string,
        @Param('id') raw: string,
        @Headers('idempotency-key') key: string,
        @Body() body: unknown,
        @Res({ passthrough: true }) res: Response,
    ) {
        if (!isUuid(raw) || !key || key.includes(',') || !/^[!-~]{1,128}$/.test(key) ||
            (body != null && (typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length))) {
            throw new UnprocessableEntityException('Expected order UUID, Idempotency-Key and empty body');
        }
        const order = raw.toLowerCase();
        const trace = String(res.locals.traceId || randomBytes(16).toString('hex'));
        const traceparent = '00-' + trace + '-' + randomBytes(8).toString('hex') + '-01';
        const { op, replay } = await this.db.transaction(async tx => {
            await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [user + ':' + key]);
            const [owned] = await tx.query(
                'SELECT id FROM shop_orders WHERE id=$1 AND user_id=$2 FOR UPDATE', [order, user],
            );
            if (!owned) throw new NotFoundException('Order not found');
            const past = await tx.findOneBy(PaymentOperation, { user_id: user, request_key: key });
            if (past) {
                if (past.order_id !== order) throw new ConflictException('Payment key already used');
                return { op: past, replay: true };
            }
            const id = randomUUID();
            const [updated] = await tx.query(`
                WITH changed AS (
                    UPDATE shop_orders SET payment_id=$2, version=version+1
                    WHERE id=$1 AND status='held' AND payment_id IS NULL AND expires_at>clock_timestamp()
                    RETURNING version
                ) SELECT version FROM changed`, [order, id]);
            if (!updated) throw new ConflictException('Payment in progress or reservation inactive');
            const op = tx.create(PaymentOperation, {
                id, order_id: order, user_id: user, request_key: key, state: 'pending' as const,
                version: 1, result: null,
            });
            await tx.save(op);
            await tx.insert(OutboxEvent, {
                event_type: 'payment.requested', order_id: order, entity_version: updated.version,
                operation_id: id, traceparent,
            });
            return { op, replay: false };
        });
        res.location('/v1/operations/' + op.id);
        res.setHeader('Idempotency-Replayed', String(replay));
        res.setHeader('Retry-After', '2');
        return this.view(op, res);
    }

    @Get('operations/:id')
    async status(@CurrentUserId() user: string, @Param('id') id: string,
                 @Res({ passthrough: true }) res: Response) {
        if (!isUuid(id)) throw new UnprocessableEntityException('Invalid operation ID');
        const op = await this.db.manager.findOneBy(PaymentOperation, { id, user_id: user });
        if (!op) throw new NotFoundException('Operation not found');
        if (!op.result) res.setHeader('Retry-After', '2');
        return this.view(op, res);
    }

    private view(op: PaymentOperation, res: Response) {
        res.setHeader('Cache-Control', 'private, no-store');
        const { id, order_id, state, version, result } = op;
        return { id, order_id, state, status: state, version, result };
    }
}
