import { MigrationInterface, QueryRunner } from 'typeorm';

export class ShippingNotice1798800000000 implements MigrationInterface {
    async up(q: QueryRunner): Promise<void> {
        await q.query(`
            ALTER TABLE notifications
                ALTER COLUMN operation_id DROP NOT NULL,
                ADD COLUMN shipped_order_id uuid UNIQUE REFERENCES shop_orders(id) ON DELETE CASCADE,
                ADD CONSTRAINT notification_source CHECK (num_nonnulls(operation_id, shipped_order_id) = 1)
        `);
    }

    async down(q: QueryRunner): Promise<void> {
        const [notice] = await q.query('SELECT 1 FROM notifications WHERE shipped_order_id IS NOT NULL LIMIT 1');
        if (notice) throw new Error('Cannot roll back while shipment notifications exist');
        await q.query(`
            ALTER TABLE notifications ALTER COLUMN operation_id SET NOT NULL,
                DROP CONSTRAINT notification_source, DROP COLUMN shipped_order_id
        `);
    }
}
