import { loginCustomers } from './test-customers.mjs';
let tokens;
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';

const require = createRequire(new URL('../backend/package.json', import.meta.url));
const { Client } = require('pg');
const env = process.env;
const db = new Client({
    host: '127.0.0.1', port: 5433, user: env.POSTGRES_USER,
    password: env.POSTGRES_PASSWORD, database: env.POSTGRES_DB,
    connectionTimeoutMillis: 5000, statement_timeout: 15000,
});
const users = [randomUUID(), randomUUID()];
const products = [randomUUID(), randomUUID()];
const report = { date: new Date().toISOString() };

async function request(port, method, path, options = {}) {
    const headers = { Authorization: tokens.get(options.user ?? users[0]) };
    if (options.key) headers['Idempotency-Key'] = options.key;
    if (options.tag) headers['If-Match'] = options.tag;
    if (options.body) headers['Content-Type'] = 'application/json';
    const r = await fetch('http://127.0.0.1:' + port + '/v1/orders' + path, {
        method, headers, body: JSON.stringify(options.body),
        signal: AbortSignal.timeout(10000),
    });
    const body = await r.json();
    assert.equal(r.headers.get('x-instance-id'), port === 8001 ? 'app-a' : 'app-b');
    const tag = r.headers.get('etag');
    if (r.ok) {
        assert.equal(tag, '"' + body.id + ':' + body.version + '"');
    } else {
        assert.match(r.headers.get('content-type') ?? '', /application\/problem\+json/);
        assert.equal(body.status, r.status);
    }
    return { status: r.status, body, tag };
}

async function stock() {
    const result = await db.query(
        'SELECT qty FROM stock WHERE product_id=ANY($1::uuid[]) ORDER BY array_position($1::uuid[],product_id)',
        [products],
    );
    return result.rows.map(row => row.qty);
}

async function setup() {
    await db.query('BEGIN');
    try {
        for (const id of users) {
            await db.query("INSERT INTO users(id,email,role) VALUES ($1,$2,'customer')", [id, id + '@example.test']);
        }
        for (const id of products) {
            await db.query("INSERT INTO products(id,title,price_minor) VALUES ($1,'Delivery test',2500)", [id]);
            await db.query('INSERT INTO stock(product_id,qty) VALUES ($1,10)', [id]);
        }
        await db.query('COMMIT');
    } catch (error) {
        await db.query('ROLLBACK');
        throw error;
    }
}

async function cleanup() {
    await db.query('BEGIN');
    try {
        await db.query('DELETE FROM shop_orders WHERE user_id=ANY($1::uuid[])', [users]);
        await db.query('DELETE FROM idempotency_keys WHERE user_id=ANY($1::uuid[])', [users]);
        await db.query('DELETE FROM users WHERE id=ANY($1::uuid[])', [users]);
        await db.query('DELETE FROM stock WHERE product_id=ANY($1::uuid[])', [products]);
        await db.query('DELETE FROM products WHERE id=ANY($1::uuid[])', [products]);
        await db.query('COMMIT');
    } catch (error) {
        await db.query('ROLLBACK');
        throw error;
    }
}

async function run() {
    const created = await request(8001, 'POST', '', {
        key: randomUUID(),
        body: { items: products.map((product_id, i) => ({ product_id, qty: i + 2 })) },
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.delivery_address, null);
    const path = '/' + created.body.id;
    const read = () => request(8002, 'GET', path);
    const patch = (port, address, tag, user) =>
        request(port, 'PATCH', path, { tag, user, body: { delivery_address: address } });
    const cancel = (port, user) => request(port, 'POST', path + '/cancel', { user });
    const first = await read();
    assert.equal(first.tag, created.tag);
    const tag = first.tag;
    const reserved = await stock();
    assert.deepEqual(reserved, [8, 7]);

    const missing = await patch(8001, 'Address A');
    assert.equal(missing.status, 428);
    assert.equal((await patch(8001, ' ', tag)).status, 422);
    assert.equal((await patch(8002, 'a'.repeat(251), tag)).status, 422);
    assert.equal((await patch(8001, 'Other', tag, users[1])).status, 404);
    assert.equal((await cancel(8002, users[1])).status, 404);
    assert.equal((await read()).tag, tag);

    const writes = await Promise.all([
        patch(8001, 'Харків, вул. Сумська, 10', tag),
        patch(8002, 'Київ, вул. Хрещатик, 1', tag),
    ]);
    const codes = writes.map(x => x.status).sort();
    assert.deepEqual(codes, [200, 412]);
    const winner = writes.find(x => x.status === 200);
    assert.equal(winner.body.version, first.body.version + 1);
    assert.notEqual(winner.tag, tag);
    assert.equal((await patch(8001, 'Stale', tag)).status, 412);
    const latest = await read();
    assert.equal(latest.body.delivery_address, winner.body.delivery_address);
    assert.equal(latest.tag, winner.tag);
    report.address = { missing: missing.status, concurrent: codes, stale: 412,
        before: first.body.version, after: latest.body.version, ownerOnly: true };
    console.table(report.address);

    const requests = Array.from({ length: 12 }, (_, i) => cancel(8001 + i % 2));
    const responses = await Promise.all(requests);
    const final = await read();
    for (const response of [...responses, await cancel(8001)]) {
        assert.equal(response.status, 200);
        assert.equal(response.body.status, 'cancelled');
        assert.deepEqual(response.body, final.body);
        assert.equal(response.tag, final.tag);
    }
    assert.equal(final.body.version, latest.body.version + 1);
    assert.equal((await patch(8002, 'After cancellation', final.tag)).status, 409);
    const restored = await stock();
    assert.deepEqual(restored, [10, 10]);
    report.cancellation = { simultaneous: requests.length, additionalRetry: 1,
        before: reserved, after: restored, version: final.body.version, status: final.body.status };
    console.table(report.cancellation);
}

await db.connect();
try {
    await setup();
    try {
        tokens = await loginCustomers(db, users);
        await run();
    } finally {
        await cleanup();
    }
} finally {
    await db.end();
}
await mkdir('experiments/latest', { recursive: true });
await writeFile('experiments/latest/order-changes.json', JSON.stringify({ ...report, passed: true }, null, 2));
console.log('PASS: address and cancellation');
