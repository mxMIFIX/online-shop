import {
    BadRequestException, ConflictException, Injectable, Logger,
    OnModuleDestroy, OnModuleInit, UnprocessableEntityException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import { IdempotencyKey } from '../database/entities/idempotency-key.entity';
import type { CreateOrderDto, OrderDto } from '../../../shared/dto';

@Injectable()
export class IdempotencyService implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(IdempotencyService.name);
    private timer?: NodeJS.Timeout;
    private running = false;

    constructor(private readonly db: DataSource) {}

    onModuleInit(): void {
        void this.cleanup();
        this.timer = setInterval(() => void this.cleanup(), 60000);
        this.timer.unref();
    }

    onModuleDestroy(): void {
        if (this.timer) clearInterval(this.timer);
    }

    private async cleanup(): Promise<void> {
        if (this.running) return;
        this.running = true;
        try {
            await this.db.query(`
                WITH expired AS (
                    SELECT user_id, operation, "key"
                    FROM idempotency_keys WHERE expires_at <= now()
                    ORDER BY expires_at LIMIT 100 FOR UPDATE SKIP LOCKED
                )
                DELETE FROM idempotency_keys i USING expired e
                WHERE (i.user_id, i.operation, i."key") = (e.user_id, e.operation, e."key")
            `);
        } catch {
            this.logger.error('Expired key cleanup failed');
        } finally {
            this.running = false;
        }
    }

    validateKey(value: unknown): string {
        if (typeof value !== 'string' || !/^[!-~]{1,128}$/.test(value) || value.includes(',')) {
            throw new BadRequestException('A valid Idempotency-Key is required');
        }
        return value;
    }

    async createOrder(
        manager: EntityManager,
        userId: string,
        key: string,
        dto: CreateOrderDto,
        execute: () => Promise<OrderDto>,
    ): Promise<{ body: OrderDto; status: number; replayed: boolean }> {
        const operation = 'POST /v1/orders';
        const identity = { user_id: userId, operation, key };
        const fingerprint = createHash('sha256')
            .update(JSON.stringify(dto.items.map(item => [item.product_id, item.qty])))
            .digest('hex');
        const [lock] = await manager.query(
            'SELECT pg_try_advisory_xact_lock(hashtextextended($1::text,0)) AS acquired',
            [JSON.stringify([userId, operation, key])],
        );
        if (!lock.acquired) throw new ConflictException('Request is already being processed');

        const repository = manager.getRepository(IdempotencyKey);
        const existing = await repository.findOne({
            where: identity,
            lock: { mode: 'pessimistic_write' },
        });
        if (existing) {
            const [{ expired }] = await manager.query(
                'SELECT $1::timestamptz <= clock_timestamp() AS expired',
                [existing.expires_at],
            );
            if (expired) {
                await repository.delete(identity);
            } else {
                if (existing.fingerprint !== fingerprint) {
                    throw new UnprocessableEntityException('Idempotency-Key was used with a different request body');
                }
                if (existing.state !== 'completed' || !existing.response_body || !existing.response_status) {
                    throw new ConflictException('Request is already being processed');
                }
                return { body: existing.response_body, status: existing.response_status, replayed: true };
            }
        }
        await manager.query(`
            INSERT INTO idempotency_keys (user_id, operation, "key", fingerprint, expires_at)
            VALUES ($1, $2, $3, $4, clock_timestamp() + interval '24 hours')
        `, [userId, operation, key, fingerprint]);
        const body = await execute();
        await manager.query(`
            UPDATE idempotency_keys SET state='completed', response_status=201, response_body=$4::jsonb
            WHERE user_id=$1 AND operation=$2 AND "key"=$3
        `, [userId, operation, key, JSON.stringify(body)]);
        return { body, status: 201, replayed: false };
    }
}
