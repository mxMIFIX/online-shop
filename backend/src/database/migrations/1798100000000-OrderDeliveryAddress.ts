import { MigrationInterface, QueryRunner } from 'typeorm';

export class OrderDeliveryAddress1798100000000 implements MigrationInterface {
    async up(q: QueryRunner): Promise<void> {
        await q.query(`
            ALTER TABLE shop_orders
            ADD COLUMN delivery_address varchar(250),
            ADD CONSTRAINT chk_delivery_address
                CHECK (delivery_address IS NULL OR length(btrim(delivery_address)) > 0)
        `);
    }

    async down(q: QueryRunner): Promise<void> {
        await q.query('ALTER TABLE shop_orders DROP COLUMN delivery_address');
    }
}
