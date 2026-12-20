import {
    MigrationInterface,
    QueryRunner,
} from 'typeorm';

export class OrderRequests1797900000000
    implements MigrationInterface {

    async up(q: QueryRunner): Promise<void> {

        await q.query(`
            CREATE TABLE order_requests (
                id uuid PRIMARY KEY,

                product_id uuid NOT NULL
                    REFERENCES products(id),

                qty int NOT NULL
                    CHECK (qty BETWEEN 1 AND 100),

                state text NOT NULL DEFAULT 'queued'
                    CHECK (
                        state IN (
                            'queued',
                            'processing',
                            'done',
                            'rejected',
                            'failed'
                        )
                    ),

                reason text,

                paid_minor bigint
                    CHECK (paid_minor >= 0),

                currency char(3) NOT NULL DEFAULT 'UAH'
                    CHECK (currency = 'UAH'),

                created_at timestamptz NOT NULL DEFAULT now(),

                received_ms float8 NOT NULL,
                started_ms float8,
                finished_ms float8,
                delivered_ms float8,

                CHECK (
                    (state = 'done') =
                    (paid_minor IS NOT NULL)
                ),

                CHECK (started_ms >= received_ms),

                CHECK (finished_ms >= started_ms),

                CHECK (delivered_ms >= finished_ms)
            )
        `);
    }

    async down(q: QueryRunner): Promise<void> {

        await q.query(`
            DROP TABLE order_requests
        `);
    }
}