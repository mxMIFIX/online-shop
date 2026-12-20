import {
    ConflictException,
    HttpException,
    Injectable,
    NotFoundException,
    UnprocessableEntityException,
} from '@nestjs/common';

import { DataSource } from 'typeorm';

import { isUuid } from '../orders/order.validation';

import {
    OrderProcessor,
    nowMs,
} from './order-processor';

import {
    WorkerPool,
    readSettings,
} from './worker-pool';

export type Job = {
    order_id: string;
    product_id: string;
    qty: number;
};

type Slot = {
    id: string;
    ready: Promise<boolean>;
};

@Injectable()
export class DpcService {

    private pool!: WorkerPool<Slot>;

    private times: number[] = [];

    constructor(
        private db: DataSource,
        private processor: OrderProcessor,
    ) {}

    async onModuleInit(): Promise<void> {

        await this.db.query(`
            UPDATE order_requests
            SET state = 'failed',
                reason = 'interrupted',
                finished_ms = GREATEST(
                    $1,
                    received_ms,
                    started_ms
                )
            WHERE state IN ('queued', 'processing')
        `, [nowMs()]);

        this.pool = new WorkerPool<Slot>(

            readSettings(),

            async job => {

                if (!await job.ready) {
                    return;
                }

                const start = nowMs();

                try {

                    await this.processor.process(job.id);

                } finally {

                    this.times.push(nowMs() - start);

                    if (this.times.length > 1000) {
                        this.times.shift();
                    }
                }
            },

            job => console.error(JSON.stringify({
                event: 'worker_error',
                id: job.id,
            })),
        );
    }

    async submit(body: Job, received: number) {

        if (
            !body ||
            !isUuid(body.order_id) ||
            !isUuid(body.product_id) ||
            !Number.isInteger(body.qty) ||
            body.qty < 1 ||
            body.qty > 100 ||
            Object.keys(body).length !== 3
        ) {
            throw new UnprocessableEntityException(
                'Invalid order request',
            );
        }

        const {
            order_id: id,
            product_id,
            qty,
        } = body;

        let release!: (ok: boolean) => void;

        const ready = new Promise<boolean>(resolve => {
            release = resolve;
        });

        const status = this.pool.offer({
            id,
            ready,
        });

        if (status === 'closed') {
            throw new HttpException(
                'Draining',
                503,
            );
        }

        if (status === 'full') {
            throw new HttpException(
                'Queue full',
                429,
            );
        }

        let saved = false;

        try {

            const rows = await this.db.query(`
                INSERT INTO order_requests (
                    id,
                    product_id,
                    qty,
                    received_ms
                )
                VALUES ($1, $2, $3, $4)
                ON CONFLICT (id) DO NOTHING
                RETURNING id, state
            `, [
                id,
                product_id,
                qty,
                received,
            ]);

            if (!rows.length) {
                throw new ConflictException(
                    'Duplicate order_id',
                );
            }

            saved = true;

            return rows[0];

        } catch (e) {

            if (e.code === '23503') {
                throw new NotFoundException(
                    'Product not found',
                );
            }

            throw e;

        } finally {

            release(saved);
        }
    }

    async read(id: string) {

        const [row] = await this.db.query(`
            SELECT *
            FROM order_requests
            WHERE id = $1
        `, [id]);

        if (!row) {
            throw new NotFoundException(
                'Request not found',
            );
        }

        if (
            row.finished_ms != null &&
            row.delivered_ms == null
        ) {

            const [first] = await this.db.query(`
                WITH r AS (
                    UPDATE order_requests
                    SET delivered_ms = COALESCE(
                        delivered_ms,
                        GREATEST($2, finished_ms)
                    )
                    WHERE id = $1
                    RETURNING delivered_ms
                )
                SELECT delivered_ms
                FROM r
            `, [id, nowMs()]);

            row.delivered_ms = first.delivered_ms;
        }

        const diff = (b: number, a: number) =>
            b == null || a == null
                ? null
                : b - a;

        return {
            ...row,

            queue_ms: diff(
                row.started_ms,
                row.received_ms,
            ),

            processing_ms: diff(
                row.finished_ms,
                row.started_ms,
            ),

            delivery_ms: diff(
                row.delivered_ms,
                row.finished_ms,
            ),
        };
    }

    async stock(id: string) {

        const [row] = await this.db.query(`
            SELECT
                product_id,
                qty,
                qty >= 0 AS invariant_ok
            FROM stock
            WHERE product_id = $1
        `, [id]);

        if (!row) {
            throw new NotFoundException(
                'Stock not found',
            );
        }

        return row;
    }

    metrics() {

        const a = [...this.times].sort(
            (x, y) => x - y,
        );

        const p = (n: number) =>
            a[Math.ceil(a.length * n / 100) - 1]
            ?? null;

        return {
            ...this.pool.metrics(),

            samples: a.length,

            latency_ms: {
                p50: p(50),
                p95: p(95),
                p99: p(99),
            },
        };
    }

    drain() {
        return this.pool.drain();
    }
}