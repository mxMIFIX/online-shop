import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';

const { Client } = createRequire(new URL('../backend/package.json', import.meta.url))('pg');
const db = new Client({
    host: '127.0.0.1', port: 5433, user: process.env.POSTGRES_USER,
    password: process.env.POSTGRES_PASSWORD, database: process.env.POSTGRES_DB,
    connectionTimeoutMillis: 8000,
});
const base = 'http://127.0.0.1:' + (process.env.NGINX_PORT || 3000);
const pad = '00000000-0000-4000-8000-000000000105';
const families = [101, 105, 201, 203, 205, 207, 210, 212].map(code =>
    '00000000-0000-4000-8000-' + String(code).padStart(12, '0'));
const options = [
    ['00000000-0000-4000-8000-000000000601', 'M', 'Блакитний', 49000, 18],
    ['00000000-0000-4000-8000-000000000602', 'L', 'Рожевий', 59000, 12],
    ['00000000-0000-4000-8000-000000000603', 'XL', 'М’ятний', 69000, 8],
];

async function api(path, expected, body, token, key) {
    const headers = {};
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body) headers['Content-Type'] = 'application/json';
    if (key) headers['Idempotency-Key'] = key;
    const response = await fetch(base + path, {
        method: body ? 'POST' : 'GET', headers, body: JSON.stringify(body),
        signal: AbortSignal.timeout(12000),
    });
    const data = response.status === 204 ? null : await response.json();
    assert.equal(response.status, expected, path + ' ' + response.status + ' ' + (data?.detail || ''));
    return data;
}

async function requireVersion() {
    for (const port of [8001, 8002]) {
        const result = await fetch('http://127.0.0.1:' + port + '/v1/products?limit=1', {
            signal: AbortSignal.timeout(6000),
        });
        assert.equal(result.status, 200);
        assert.equal(result.headers.get('x-catalog-version'), '2', 'Upgrade replica ' + port + ' first');
        await result.json();
    }
}

async function transaction(task) {
    await db.query('BEGIN');
    try {
        await db.query("SET LOCAL lock_timeout = '5s'");
        const output = await task();
        await db.query('COMMIT');
        return output;
    } catch (error) {
        await db.query('ROLLBACK');
        throw error;
    }
}

async function configure(mode) {
    if (mode === 'on') await requireVersion();
    await transaction(async () => {
        const parent = await db.query(`
            SELECT p.id,p.title,p.variants_enabled,s.qty FROM products p JOIN stock s ON s.product_id=p.id
            WHERE p.id=$1 AND p.parent_id IS NULL FOR UPDATE OF p
        `, [pad]);
        assert.equal(parent.rowCount, 1, 'Missing Mouse Pad');
        if (mode === 'off') {
            await db.query('UPDATE products SET variants_enabled=false WHERE id=ANY($1::uuid[])', [families]);
            return;
        }
        for (const [id, size, color, price, qty] of options) {
            const added = await db.query(`
                INSERT INTO products(id,parent_id,title,variant_size,variant_color,price_minor,on_sale)
                VALUES($1,$2,$3,$4,$5,$6,false) ON CONFLICT(id) DO NOTHING
            `, [id, pad, parent.rows[0].title + ' · ' + size + ' · ' + color, size, color, price]);
            if (added.rowCount) await db.query('INSERT INTO stock(product_id,qty) VALUES($1,$2)', [id, qty]);
            const match = await db.query(`
                SELECT p.id FROM products p JOIN stock s ON s.product_id=p.id
                WHERE p.id=$1 AND p.parent_id=$2 AND p.variant_size=$3 AND p.variant_color=$4
                  AND p.price_minor=$5 AND p.currency='UAH' AND NOT p.on_sale AND s.qty>=0
            `, [id, pad, size, color, price]);
            assert.equal(match.rowCount, 1, 'Unexpected SKU data ' + id);
        }
        if (mode === 'on') await db.query('UPDATE products SET variants_enabled=true WHERE id=ANY($1::uuid[])', [families]);
    });
}

async function catalog(id) {
    let cursor = '';
    do {
        const page = await api('/v1/products?limit=50' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''), 200);
        const item = page.items.find(p => p.id === id);
        if (item) return item;
        cursor = page.next_cursor;
    } while (cursor);
    throw new Error('Missing parent ' + id);
}

async function check() {
    await requireVersion();
    const credentials = { email: randomUUID() + '@example.com', password: randomUUID() };
    const customer = await api('/v1/auth/register', 201, credentials);
    const parent = randomUUID();
    const child = randomUUID();
    const ids = [parent, child];
    const fixture = JSON.parse(await readFile(new URL('./legacy-order.json', import.meta.url), 'utf8'));
    const quantity = async () => {
        const rows = (await db.query('SELECT product_id,qty FROM stock WHERE product_id=ANY($1::uuid[])', [ids])).rows;
        return ids.map(id => rows.find(row => row.product_id === id).qty);
    };
    const toggle = enabled => db.query('UPDATE products SET variants_enabled=$1 WHERE id=$2', [enabled, parent]);
    try {
        const { access_token: token } = await api('/v1/auth/login', 200, credentials);
        await transaction(async () => {
            await db.query("INSERT INTO products(id,title,price_minor) VALUES($1,'Test pad',10000)", [parent]);
            await db.query(`INSERT INTO products(id,title,price_minor,on_sale,parent_id,variant_size,variant_color)
                VALUES($1,'Test pad L',15000,false,$2,'L','Blue')`, [child, parent]);
            await db.query('INSERT INTO stock(product_id,qty) VALUES($1,5),($2,2)', ids);
        });
        assert.equal((await catalog(parent)).variants, undefined);
        const legacy = { items: fixture.items.map(item => ({ ...item, product_id: parent })) };
        const buy = (body, status = 201, key = randomUUID()) => api('/v1/orders', status, body, token, key);
        const cancel = order => api('/v1/orders/' + order.id + '/cancel', 200, {}, token);
        const variant = { items: [{ product_id: child, qty: 1 }] };
        await buy(variant, 409);
        const old = await buy(legacy);
        assert.equal(old.items[0].product_id, parent);
        assert.equal(old.total_minor, 10000);
        await cancel(old);
        assert.deepEqual(await quantity(), [5, 2]);
        console.log('PASS default SKU and disabled flag');
        await toggle(true);
        const listing = await catalog(parent);
        assert.equal(listing.variants.length, 1);
        assert.equal(listing.variants[0].id, child);
        assert.equal(listing.variants[0].stock, 2);
        const legacyAgain = await buy(legacy);
        assert.deepEqual(await quantity(), [4, 2]);
        await cancel(legacyAgain);
        const key = randomUUID();
        const mixed = { items: [...legacy.items, ...variant.items] };
        const order = await buy(mixed, 201, key);
        assert.equal(order.total_minor, 25000);
        assert.equal(order.items.length, 2);
        assert.deepEqual(await quantity(), [4, 1]);
        const replay = await api('/v1/orders', 201, mixed, token, key);
        assert.equal(replay.id, order.id);
        await buy({ items: [...legacy.items, { product_id: child, qty: 2 }] }, 409);
        assert.deepEqual(await quantity(), [4, 1]);
        console.log('PASS old requests, mixed order, replay and stock isolation');
        await toggle(false);
        assert.equal((await catalog(parent)).variants, undefined);
        await buy(variant, 409);
        assert.equal((await api('/v1/orders/' + order.id, 200, undefined, token)).items.length, 2);
        await cancel(order);
        await cancel(order);
        assert.deepEqual(await quantity(), [5, 2]);
        console.log('PASS rollback, order history and repeated cancellation');
        await toggle(true);
        const attempts = await Promise.all([1, 2, 3].map(async () => {
            const response = await fetch(base + '/v1/orders', {
                method: 'POST', headers: { Authorization: 'Bearer ' + token,
                    'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
                body: JSON.stringify(variant), signal: AbortSignal.timeout(15000),
            });
            return { status: response.status, order: await response.json() };
        }));
        assert.deepEqual(attempts.map(a => a.status).sort(), [201, 201, 409]);
        assert.deepEqual(await quantity(), [5, 0]);
        for (const attempt of attempts) if (attempt.status === 201) await cancel(attempt.order);
        assert.deepEqual(await quantity(), [5, 2]);
        console.log('PASS three concurrent requests for two units', attempts.map(a => a.status));
    } finally {
        await transaction(async () => {
            await db.query('DELETE FROM shop_orders WHERE user_id=$1', [customer.id]);
            await db.query('DELETE FROM users WHERE id=$1 AND email=$2', [customer.id, credentials.email]);
            await db.query('DELETE FROM stock WHERE product_id=ANY($1::uuid[])', [ids]);
            await db.query('DELETE FROM products WHERE id=$1', [child]);
            await db.query('DELETE FROM products WHERE id=$1', [parent]);
        });
    }
}

const action = process.argv[2] ?? 'status';
assert(['status', 'prepare', 'on', 'off', 'check'].includes(action), 'Use prepare, on, off, status or check');
await db.connect();
try {
    if (action === 'check') await check();
    else if (action !== 'status') await configure(action);
    const result = await db.query(`
        SELECT p.title,s.qty,p.price_minor,base.variants_enabled AS enabled
        FROM products p JOIN stock s ON s.product_id=p.id
        JOIN products base ON base.id=COALESCE(p.parent_id,p.id)
        WHERE base.id=$1 ORDER BY p.parent_id NULLS FIRST,p.price_minor
    `, [pad]);
    console.table(result.rows);
} finally {
    await db.end();
}
