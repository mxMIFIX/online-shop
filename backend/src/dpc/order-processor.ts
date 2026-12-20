import {
    ConflictException,
    Injectable,
    NotFoundException,
} from '@nestjs/common';

import { performance } from 'node:perf_hooks';

import {
    setTimeout as sleep,
} from 'node:timers/promises';

import { DataSource } from 'typeorm';

import {
    OrderRequest,
} from '../database/entities/order-request.entity';

import {
    reserveStock,
} from '../stock/reserve-stock';

export const nowMs = () =>
    performance.timeOrigin + performance.now();

export function fraudDelay(id: string): number {

    return 80 + parseInt(id.slice(0, 4), 16) % 321;
}

export async function checkFraud(
    id: string,
    qty: number,
): Promise<void> {

    await sleep(fraudDelay(id));

    if (qty > 50) {
        throw new ConflictException(
            'Antifraud limit',
        );
    }
}

@Injectable()
export class OrderProcessor {

    constructor(
        private readonly db: DataSource,
    ) {}

    async process(id: string): Promise<void> {

        const repo = this.db.getRepository(OrderRequest);

        const start = nowMs();

        const claim = await repo.update(
            {
                id,
                state: 'queued',
            },
            {
                state: 'processing',
                started_ms: start,
            },
        );

        if (claim.affected !== 1) {
            return;
        }

        try {

            const job = await repo.findOneByOrFail({
                id,
            });

            await checkFraud(id, job.qty);

            await this.db.transaction(async manager => {

                const product = await reserveStock(
                    manager,
                    job.product_id,
                    job.qty,
                );

                const result = await manager.update(
                    OrderRequest,
                    {
                        id,
                        state: 'processing',
                    },
                    {
                        state: 'done',

                        paid_minor: String(
                            product.price_minor * job.qty,
                        ),

                        finished_ms: nowMs(),
                    },
                );

                if (result.affected !== 1) {
                    throw new Error(
                        'Invalid request state',
                    );
                }
            });

        } catch (error) {

            const business =
                error instanceof ConflictException ||
                error instanceof NotFoundException;

            await repo.update(
                {
                    id,
                    state: 'processing',
                },
                {
                    state: business
                        ? 'rejected'
                        : 'failed',

                    reason: business
                        ? error.message
                        : 'Processing error',

                    finished_ms: nowMs(),
                },
            );

            if (!business) {
                throw error;
            }
        }
    }
}