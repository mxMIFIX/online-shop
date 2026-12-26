import type { MigrationInterface, QueryRunner } from 'typeorm';

const id = '00000000-0000-4000-8000-000000000213';

export class PortableSsd1799100000000 implements MigrationInterface {
    async up(q: QueryRunner): Promise<void> {
        await q.query(
            'INSERT INTO products(id, title, price_minor) VALUES ($1, $2, $3)',
            [id, 'Portable SSD 1 TB', 329000],
        );
        await q.query('INSERT INTO stock(product_id, qty) VALUES ($1, $2)', [id, 12]);
    }

    async down(q: QueryRunner): Promise<void> {
        const used = await q.query(`
            SELECT 1 FROM order_lines WHERE product_id=$1
            UNION ALL SELECT 1 FROM order_requests WHERE product_id=$1 LIMIT 1
        `, [id]);
        if (used.length) throw new Error('Cannot remove SSD with order history');
        await q.query('DELETE FROM stock WHERE product_id=$1', [id]);
        await q.query('DELETE FROM products WHERE id=$1', [id]);
    }
}
