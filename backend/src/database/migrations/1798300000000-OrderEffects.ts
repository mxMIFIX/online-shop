import { MigrationInterface, QueryRunner } from 'typeorm';

export class OrderEffects1798300000000 implements MigrationInterface {
    async up(q: QueryRunner): Promise<void> {
        await q.query('ALTER TABLE order_requests ADD COLUMN request_key varchar(128)');
        await q.query('CREATE UNIQUE INDEX order_request_key ON order_requests(request_key)');
        await q.query(`
            CREATE TABLE order_effects (
                order_id uuid PRIMARY KEY REFERENCES order_requests(id) ON DELETE CASCADE,
                decision text NOT NULL CHECK (decision IN ('done', 'rejected')),
                paid_minor bigint CHECK (paid_minor >= 0),
                reason text,
                deliveries integer NOT NULL DEFAULT 1 CHECK (deliveries > 0),
                first_execution uuid NOT NULL,
                last_execution uuid NOT NULL,
                created_at timestamptz NOT NULL DEFAULT now(),
                CHECK ((decision = 'done') = (paid_minor IS NOT NULL))
            )
        `);
    }

    async down(q: QueryRunner): Promise<void> {
        await q.query('DROP TABLE order_effects');
        await q.query('ALTER TABLE order_requests DROP COLUMN request_key');
    }
}
