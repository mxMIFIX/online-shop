import {
    Body, ConflictException, Controller, Headers, HttpCode, Injectable,
    NotFoundException, Post, UnauthorizedException, UnprocessableEntityException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import { DataSource } from 'typeorm';
import { OrderRequest } from '../database/entities/order-request.entity';
import { OrderEffect } from '../database/entities/order-effect.entity';
import { reserveStock } from '../stock/reserve-stock';
import { isUuid } from '../orders/order.validation';

export const nowMs = () => performance.timeOrigin + performance.now();

export function fraudDelay(id: string): number {
    return 80 + parseInt(id.slice(0, 4), 16) % 321;
}

export async function checkFraud(id: string, qty: number): Promise<void> {
    await sleep(fraudDelay(id));
    if (qty > 50) throw new ConflictException('Antifraud limit');
}

type Delivery = { order_id: string; approved: boolean; execution: string };

@Injectable()
export class OrderProcessor {
    readonly mode = process.env.DPC_MODE ?? 'ray';
    readonly delay = Number(process.env.RECEIVER_DELAY_MS ?? 0);

    constructor(private readonly db: DataSource) {
        if (!['local', 'ray'].includes(this.mode) || !Number.isSafeInteger(this.delay) ||
            this.delay < 0 || this.delay > 3000) throw new Error('Invalid DPC settings');
        if (this.mode === 'ray' && (process.env.RAY_SECRET?.length ?? 0) < 32) {
            throw new Error('Set a random RAY_SECRET of at least 32 characters');
        }
    }

    async receive(input: Delivery) {
        if (!input || !isUuid(input.order_id) || !isUuid(input.execution) ||
            typeof input.approved !== 'boolean') throw new UnprocessableEntityException();
        if (this.delay) await sleep(this.delay);
        const result = await this.db.transaction(async tx => {
            const job = await tx.findOne(OrderRequest, {
                where: { id: input.order_id },
                lock: { mode: 'pessimistic_write' },
            });
            if (!job) throw new NotFoundException();
            const previous = await tx.findOneBy(OrderEffect, { order_id: job.id });
            if (previous) {
                await tx.update(OrderEffect, { order_id: job.id }, {
                    deliveries: previous.deliveries + 1,
                    last_execution: input.execution,
                });
                return { order_id: job.id, decision: previous.decision, paid_minor: previous.paid_minor,
                    reason: previous.reason, replayed: true };
            }
            if (job.state !== 'processing') throw new ConflictException('Inactive request');
            let paid: string | null = null;
            let reason: string | null = null;
            if (!input.approved) {
                reason = 'Antifraud limit';
            } else {
                try {
                    const product = await reserveStock(tx, job.product_id, job.qty);
                    paid = String(product.price_minor * job.qty);
                } catch (error) {
                    if (!(error instanceof ConflictException || error instanceof NotFoundException)) throw error;
                    reason = error.message;
                }
            }
            const decision: OrderEffect['decision'] = paid === null ? 'rejected' : 'done';
            const record = { order_id: job.id, decision, paid_minor: paid, reason };
            await tx.insert(OrderEffect, {
                ...record, first_execution: input.execution, last_execution: input.execution,
            });
            return { ...record, replayed: false };
        });
        console.log(JSON.stringify({ event: result.replayed ? 'effect.replayed' : 'effect.saved',
            order_id: result.order_id, execution: input.execution, decision: result.decision }));
        return result;
    }

    async recover() {
        await this.db.transaction(async tx => {
            await tx.query(`
                UPDATE order_requests r SET state = e.decision, reason = e.reason,
                    paid_minor = e.paid_minor, finished_ms = greatest($1,r.started_ms,r.received_ms)
                FROM order_effects e WHERE r.id = e.order_id AND r.state = 'processing'
            `, [nowMs()]);
            await tx.query(`
                UPDATE order_requests SET state = 'failed', reason = 'interrupted',
                    finished_ms = greatest($1, started_ms, received_ms)
                WHERE state IN ('processing','queued')
            `, [nowMs()]);
        });
    }

    async process(id: string) {
        const repo = this.db.getRepository(OrderRequest);
        const claimed = await repo.update({ id, state: 'queued' },
            { state: 'processing', started_ms: nowMs() });
        if (claimed.affected !== 1) return;
        let acknowledged = false;
        try {
            const job = await repo.findOneByOrFail({ id });
            if (this.mode === 'local') {
                let approved = true;
                try {
                    await checkFraud(id, job.qty);
                } catch (e) {
                    if (!(e instanceof ConflictException)) throw e;
                    approved = false;
                }
                await this.receive({ order_id: id, approved, execution: randomUUID() });
            } else {
                const response = await fetch('http://ray-head:8090/dispatch', {
                    method: 'POST',
                    headers: {
                        Authorization: 'Bearer ' + process.env.RAY_SECRET,
                        'Content-Type': 'application/json',
                    },
                    body: JSON.stringify({ order_id: id, qty: job.qty }),
                    signal: AbortSignal.timeout(70000),
                });
                if (!response.ok) throw new Error('Dispatch HTTP ' + response.status);
                const result = await response.json() as { order_id: string };
                if (result.order_id !== id) throw new Error('Unexpected Ray result');
            }
            acknowledged = true;
        } finally {
            await this.db.transaction(async tx => {
                const job = await tx.findOne(OrderRequest, {
                    where: { id }, lock: { mode: 'pessimistic_write' },
                });
                if (job?.state !== 'processing') return;
                const effect = await tx.findOneBy(OrderEffect, { order_id: id });
                await tx.update(OrderRequest, { id }, {
                    state: effect?.decision ?? 'failed',
                    paid_minor: effect?.paid_minor ?? null,
                    reason: effect ? effect.reason : 'No committed effect',
                    finished_ms: Math.max(nowMs(), job.started_ms ?? job.received_ms),
                });
                console.log(JSON.stringify({ event: 'order.finished', id, acknowledged,
                    deliveries: effect?.deliveries ?? 0 }));
            });
        }
    }
}

@Controller('internal')
export class EffectReceiver {
    constructor(private readonly processor: OrderProcessor) {}

    @Post('effects')
    @HttpCode(200)
    receive(@Headers('authorization') header: string, @Body() body: Delivery) {
        if (this.processor.mode !== 'ray' || header !== 'Bearer ' + process.env.RAY_SECRET) {
            throw new UnauthorizedException();
        }
        return this.processor.receive(body);
    }
}
