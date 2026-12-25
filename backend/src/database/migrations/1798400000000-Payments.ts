import { MigrationInterface, QueryRunner } from 'typeorm';

export class Payments1798400000000 implements MigrationInterface {
    async up(q: QueryRunner): Promise<void> {
        await q.query(`
            CREATE TABLE payment_operations (
                id uuid PRIMARY KEY,
                order_id uuid NOT NULL REFERENCES shop_orders(id) ON DELETE CASCADE,
                user_id uuid NOT NULL REFERENCES users(id),
                request_key varchar(128) NOT NULL,
                state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','running','failed','succeeded')),
                version int NOT NULL DEFAULT 1,
                result jsonb,
                created_at timestamptz NOT NULL DEFAULT now(),
                UNIQUE(user_id, request_key),
                CHECK ((state IN ('succeeded','failed')) = (result IS NOT NULL))
            );
            CREATE UNIQUE INDEX payment_one_active ON payment_operations(order_id) WHERE state <> 'failed';
            ALTER TABLE shop_orders ADD COLUMN payment_id uuid;
            CREATE TABLE outbox_events (
                id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
                event_type text NOT NULL,
                order_id uuid NOT NULL,
                entity_version int NOT NULL,
                operation_id uuid,
                traceparent text NOT NULL,
                created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
                published_at timestamptz
            );
            CREATE INDEX outbox_pending ON outbox_events(created_at,id) WHERE published_at IS NULL;
            CREATE TABLE processed_messages (
                handler text NOT NULL,
                event_id uuid NOT NULL,
                processed_at timestamptz NOT NULL DEFAULT now(),
                PRIMARY KEY(handler,event_id)
            );
            CREATE TABLE notifications (
                id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
                user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                operation_id uuid NOT NULL UNIQUE REFERENCES payment_operations(id) ON DELETE CASCADE,
                message text NOT NULL,
                created_at timestamptz NOT NULL DEFAULT now()
            )
        `);
    }

    async down(q: QueryRunner): Promise<void> {
        await q.query(`
            DROP TABLE notifications, processed_messages, outbox_events;
            ALTER TABLE shop_orders DROP COLUMN payment_id;
            DROP TABLE payment_operations
        `);
    }
}
