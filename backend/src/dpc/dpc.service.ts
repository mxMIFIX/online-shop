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

function normalizeOrderId(value: unknown): string {
    if (typeof value !== 'string') return '';
    const id = value.toLowerCase();
    if (/^[0-9a-f]{12}$/.test(id)) return id.slice(0, 8) + '-' + id.slice(8) + '-4000-8000-c13000000000';
    if (/^[0-9a-f]{32}$/.test(id)) {
        return [id.slice(0, 8), id.slice(8, 12), id.slice(12, 16), id.slice(16, 20), id.slice(20)].join('-');
    }
    return id;
}

type Accepted = { id: string; state: 'queued' };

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

        await this.processor.recover();
        const settings = readSettings();
        const limit = process.env.IN_FLIGHT_LIMIT ?? String(settings.workers);
        if (this.processor.mode === 'ray') {
            settings.workers = readSettings({ WORKERS: limit }).workers;
        }

        this.pool = new WorkerPool<Slot>(

            settings,

            async job => {

                this.peak = Math.max(this.peak, this.pool.metrics().in_flight);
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

    private readonly submitting = new Map<string, { body: string; result: Promise<Accepted> }>();
    private peak = 0;

    async submit(body: Job, received: number, key?: string): Promise<Accepted> {
        const orderId = normalizeOrderId(body?.order_id);
        if (!body || !isUuid(orderId) || !isUuid(body.product_id) ||
            !Number.isInteger(body.qty) || body.qty < 1 || body.qty > 100 ||
            Object.keys(body).length !== 3) {
            throw new UnprocessableEntityException('Invalid order request');
        }
        const job = { order_id: orderId,
            product_id: body.product_id.toLowerCase(), qty: body.qty };
        if (key === undefined) return this.accept(job, received, null);
        if (!/^[A-Za-z0-9._:-]{1,128}$/.test(key)) {
            throw new UnprocessableEntityException('Invalid Idempotency-Key');
        }
        const canonical = JSON.stringify(job);
        const pending = this.submitting.get(key);
        if (pending) {
            if (pending.body !== canonical) throw new ConflictException('Key already used');
            return pending.result;
        }
        const result = this.submitOnce(job, received, key);
        this.submitting.set(key, { body: canonical, result });
        try {
            return await result;
        } finally {
            this.submitting.delete(key);
        }
    }

    private async existing(job: Job, key: string): Promise<Accepted | null> {
        const [row] = await this.db.query(
            'SELECT id, product_id, qty FROM order_requests WHERE request_key = $1', [key],
        );
        if (!row) return null;
        if (row.id !== job.order_id || row.product_id !== job.product_id || row.qty !== job.qty) {
            throw new ConflictException('Key already used');
        }
        return { id: row.id, state: 'queued' };
    }

    private async submitOnce(job: Job, received: number, key: string) {
        const previous = await this.existing(job, key);
        return previous ?? this.accept(job, received, key);
    }

    private async accept(job: Job, received: number, key: string | null): Promise<Accepted> {
        const { order_id: id, product_id, qty } = job;
        let release!: (ok: boolean) => void;
        const ready = new Promise<boolean>(resolve => { release = resolve; });
        const status = this.pool.offer({ id, ready });
        if (status === 'closed') throw new HttpException('Draining', 503);
        if (status === 'full') throw new HttpException('Queue full', 429);
        let saved = false;
        try {
            const rows = await this.db.query(`
                INSERT INTO order_requests(id, product_id, qty, received_ms, request_key)
                VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING id, state
            `, [id, product_id, qty, received, key]);
            if (!rows.length) {
                const previous = key ? await this.existing(job, key) : null;
                if (previous) return previous;
                throw new ConflictException('Duplicate order_id');
            }
            saved = true;
            return rows[0];
        } catch (e) {
            if (e.code === '23503') throw new NotFoundException('Product not found');
            throw e;
        } finally {
            release(saved);
        }
    }

    async read(id: string) {

        const [row] = await this.db.query(`
            SELECT id, product_id, qty, state, reason, paid_minor, currency,
                created_at, received_ms, started_ms, finished_ms, delivered_ms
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
            in_flight_limit: this.pool.metrics().workers,
            peak_in_flight: this.peak,
            receiver_delay_ms: this.processor.delay,
            ray_enabled: Number(this.processor.mode === 'ray'),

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