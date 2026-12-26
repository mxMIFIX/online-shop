import type { MigrationInterface, QueryRunner } from 'typeorm';

type Model = [code: number, title: string, price: number, stock: number];
type Family = [code: number, sizes: string[], prices: number[], colors: number];

const models: Model[] = [
    [201, 'Laptop Sleeve', 890, 16],
    [203, 'Wireless Controller', 2190, 11],
    [205, 'Air Buds', 1690, 14],
    [204, 'Laptop Stand', 1190, 20],
    [212, 'Pocket Speaker', 1290, 9],
    [206, 'Drawing Tablet', 2790, 12],
    [207, 'USB-C Cable', 290, 38],
    [210, 'Tech Organizer', 690, 15],
    [211, 'Mirrorless Camera', 18490, 4],
    [209, 'USB-C Hub', 1490, 18],
    [202, 'Studio Speaker', 3490, 7],
    [208, 'Home Camera', 1990, 13],
];

const palette = ['Лавандовий', 'Блакитний', 'Рожевий', 'М’ятний'];
const families: Family[] = [
    [101, ['Стандарт'], [2500], 4],
    [105, ['M', 'L', 'XL'], [490, 590, 690], 4],
    [201, ['13″', '14″', '16″'], [890, 990, 1090], 4],
    [203, ['Стандарт'], [2190], 4],
    [205, ['Стандарт'], [1690], 4],
    [207, ['1 м', '2 м', '3 м'], [290, 390, 490], 4],
    [210, ['S', 'M', 'L'], [690, 790, 890], 4],
    [212, ['Стандарт'], [1290], 4],
];
const uuid = (code: number) => '00000000-0000-4000-8000-' + String(code).padStart(12, '0');
const original = new Map([[10501, 601], [10512, 602], [10523, 603]]);
const quantities = new Map([[601, 18], [602, 12], [603, 8]]);

function options() {
    return families.flatMap(([base, sizes, prices, count]) =>
        sizes.flatMap((size, i) => palette.slice(0, count).flatMap((color, j) => {
            if (i === 0 && j === 0) return [];
            const key = base * 100 + i * 10 + j;
            const code = original.get(key) ?? key;
            return [{
                code, base, color, size, price: prices[i] * 100,
                qty: quantities.get(code) ?? 5 + (code * 7) % 16,
            }];
        })),
    );
}

export class CatalogCollection1798900000000 implements MigrationInterface {
    async up(q: QueryRunner): Promise<void> {
        for (const [rank, [code, title, price, qty]] of models.entries()) {
            await q.query(`
                INSERT INTO products(id,title,price_minor,created_at)
                VALUES($1,$2,$3,now()-$4::int * interval '1 millisecond')
            `, [uuid(code), title, price * 100, rank]);
            await q.query('INSERT INTO stock(product_id,qty) VALUES($1,$2)', [uuid(code), qty]);
        }
        for (const item of options()) {
            const id = uuid(item.code);
            const parent = uuid(item.base);
            const label = item.size === 'Стандарт' ? item.color : item.size + ' · ' + item.color;
            const rows = await q.query(`
                INSERT INTO products(id,parent_id,title,variant_size,variant_color,price_minor,on_sale)
                SELECT $1,p.id,p.title || ' · ' || $3,$4,$5,$6,false FROM products p WHERE p.id=$2
                ON CONFLICT(id) DO NOTHING RETURNING id
            `, [id, parent, label, item.size, item.color, item.price]);
            if (rows.length) {
                await q.query('INSERT INTO stock(product_id,qty) VALUES($1,$2)', [id, item.qty]);
            } else {
                const existing = await q.query(`
                    SELECT 1 FROM products p JOIN stock s ON s.product_id=p.id
                    WHERE p.id=$1 AND p.parent_id=$2 AND variant_size=$3 AND variant_color=$4
                      AND price_minor=$5 AND NOT on_sale
                `, [id, parent, item.size, item.color, item.price]);
                if (!quantities.has(item.code) || !existing.length) throw new Error('Unexpected SKU ' + id);
            }
        }
        await q.query('UPDATE products SET variants_enabled=true WHERE id=ANY($1::uuid[])',
            [families.map(([code]) => uuid(code))]);
    }

    async down(q: QueryRunner): Promise<void> {
        const children = options().filter(item => !quantities.has(item.code)).map(item => uuid(item.code));
        const parents = models.map(([code]) => uuid(code));
        const ids = [...children, ...parents];
        const used = await q.query(`
            SELECT 1 FROM order_lines WHERE product_id=ANY($1::uuid[])
            UNION ALL SELECT 1 FROM order_requests WHERE product_id=ANY($1::uuid[]) LIMIT 1
        `, [ids]);
        if (used.length) throw new Error('Cannot remove products with order history');
        await q.query('DELETE FROM stock WHERE product_id=ANY($1::uuid[])', [ids]);
        await q.query('DELETE FROM products WHERE id=ANY($1::uuid[])', [children]);
        await q.query('DELETE FROM products WHERE id=ANY($1::uuid[])', [parents]);
        await q.query('UPDATE products SET variants_enabled=false WHERE id=$1', [uuid(101)]);
    }
}
