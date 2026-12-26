import type { MigrationInterface, QueryRunner } from 'typeorm';

const palettes: [number, string[]][] = [
    [101, ['Графіт', 'Лід', 'Фісташка']],
    [201, ['Пісочний', 'Шавлія', 'Бордо']],
    [203, ['Кобальт', 'Кораловий', 'Лайм']],
    [205, ['Перлинний', 'Персиковий', 'Бузковий']],
    [207, ['Сріблястий', 'Бірюза', 'Мандарин']],
    [210, ['Хакі', 'Джинсовий', 'Теракота']],
    [212, ['Лимонний', 'Малина', 'Смарагд']],
];

const uuid = (code: number) => '00000000-0000-4000-8000-' + String(code).padStart(12, '0');

const additions = palettes.flatMap(([base, colors]) =>
    Array.from({ length: [201, 207, 210].includes(base) ? 3 : 1 }, (_, size) =>
        colors.map((color, i) => {
            const source = base * 100 + size * 10 + i + 1;
            return { source: uuid(source), id: uuid(source + 3), color, qty: 7 + source % 13 };
        }),
    ).flat(),
);

export class ProductColors1799000000000 implements MigrationInterface {
    async up(q: QueryRunner): Promise<void> {
        for (const { source, id, color, qty } of additions) {
            const rows = await q.query(`
                INSERT INTO products(id,parent_id,title,variant_size,variant_color,price_minor,on_sale)
                SELECT $1,v.parent_id,p.title || ' · ' ||
                    CASE WHEN v.variant_size='Стандарт' THEN '' ELSE v.variant_size || ' · ' END ||
                    $2::text,v.variant_size,$2::text,v.price_minor,false
                FROM products v JOIN products p ON p.id=v.parent_id
                WHERE v.id=$3 RETURNING id
            `, [id, color, source]);
            if (!rows.length) throw new Error('Missing product variant ' + source);
            await q.query('INSERT INTO stock(product_id,qty) VALUES($1,$2)', [id, qty]);
        }
    }

    async down(q: QueryRunner): Promise<void> {
        const ids = additions.map(item => item.id);
        await q.query('DELETE FROM stock WHERE product_id=ANY($1::uuid[])', [ids]);
        await q.query('DELETE FROM products WHERE id=ANY($1::uuid[])', [ids]);
    }
}
