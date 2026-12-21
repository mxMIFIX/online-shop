import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { setTimeout as sleep } from 'node:timers/promises';
import { mkdir, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const env = process.env;

assert.ok(
    env.API_TOKEN &&
    env.POSTGRES_DB &&
    env.POSTGRES_USER,
    'Check .env configuration',
);

const require = createRequire(
    new URL('../backend/package.json', import.meta.url),
);

const { Pool } = require('pg');

const db = new Pool({
    host: '127.0.0.1',
    port: 5433,
    database: env.POSTGRES_DB,
    user: env.POSTGRES_USER,
    password: env.POSTGRES_PASSWORD,
    connectionTimeoutMillis: 5000,
});

const product = randomUUID();
const customer = randomUUID();

const api = 'http://127.0.0.1:8000';

const web =
    'http://127.0.0.1:' + (env.NGINX_PORT || 3000);

const compose = (...args) =>
    promisify(execFile)(
        'docker',
        ['compose', ...args],
    );

const sql = (text, args = [product]) =>
    db.query(text, args);

const now = () => performance.now();

const report = {
    product,
    date: new Date().toISOString(),
};

async function http(
    path,
    body,
    expected = 200,
    site = false,
) {

    const headers = site
        ? { 'X-User-Id': customer }
        : { Authorization: 'Bearer ' + env.API_TOKEN };

    const response = await fetch(
        (site ? web : api) + path,
        {
            method: body ? 'POST' : 'GET',

            headers: {
                ...headers,
                'Content-Type': 'application/json',
            },

            body: JSON.stringify(body),

            signal: AbortSignal.timeout(5000),
        },
    );

    const data = await response.json();

    assert.equal(
        response.status,
        expected,
        path + ' HTTP ' +
        response.status + ' ' +
        (data.detail || ''),
    );

    return data;
}

const metrics = () => http('/metrics');

const stock = async () =>
    (await http('/v1/stock/' + product)).qty;

const submit = (qty, slow = false) =>
    http(
        '/v1/order-requests',
        {
            order_id: slow
                ? '0140' + randomUUID().slice(4)
                : randomUUID(),

            product_id: product,
            qty,
        },
        202,
    );

async function result({ id }) {

    for (let i = 0; i < 200; i++) {

        const row = await http(
            '/v1/order-requests/' + id,
        );

        if (
            !['queued', 'processing'].includes(row.state)
        ) {
            return row;
        }

        await sleep(30);
    }

    throw new Error('Timeout ' + id);
}


async function race() {

    console.log('\nRace condition');

    const buyers = [1, 2, 3];

    const snapshots = await Promise.all(
        buyers.map(async () => {

            const response = await sql(`
                SELECT qty
                FROM stock
                WHERE product_id = $1
            `);

            return response.rows[0].qty;
        }),
    );

    const sales = await Promise.all(
        snapshots.map(async qty => {

            if (qty < 1) {
                return 0;
            }

            await sql(`
                UPDATE stock
                SET qty = $2
                WHERE product_id = $1
            `, [product, qty - 1]);

            return 1;
        }),
    );

    const unsafe = {
        initial: 1,
        sold: sales.reduce((a, b) => a + b, 0),
        left: await stock(),
    };

    assert.ok(
        unsafe.sold + unsafe.left > unsafe.initial,
    );

    await sql(`
        UPDATE stock
        SET qty = 1
        WHERE product_id = $1
    `);

    const rows = await Promise.all(
        buyers.map(async () =>
            result(await submit(1)),
        ),
    );

    const safe = {
        initial: 1,

        sold: rows.filter(
            row => row.state === 'done',
        ).length,

        left: await stock(),
    };

    assert.equal(safe.sold, 1);
    assert.equal(safe.left, 0);

    assert.equal(
        rows.filter(
            row => row.state === 'rejected',
        ).length,
        2,
    );

    report.race = {
        unsafe,
        safe,
    };

    console.table(report.race);

    console.log('PASS: stock synchronization');
}


async function little() {

    console.log("\nLittle's law");

    const rows = [];
    const samples = [];

    let running = true;

    const start = now();

    async function monitor() {

        do {

            const m = await metrics();

            samples.push({
                t: now() - start,
                n: m.queue_length + m.in_flight,
            });

            await sleep(20);

        } while (running);
    }

    const watching = monitor();

    async function client() {

        for (let i = 0; i < 20; i++) {

            const row = await result(
                await submit(51),
            );

            assert.equal(
                row.reason,
                'Antifraud limit',
            );

            rows.push({
                id: row.id,
                ms: row.finished_ms - row.received_ms,
            });
        }
    }

    try {

        await Promise.all(
            Array.from(
                { length: 6 },
                client,
            ),
        );

    } finally {

        running = false;

        await watching;
    }

    const ms = now() - start;

    samples.push({
        t: ms,
        n: 0,
    });

    let area = 0;

    for (let i = 1; i < samples.length; i++) {

        const a = samples[i - 1];
        const b = samples[i];

        area += (a.n + b.n) * (b.t - a.t) / 2;
    }

    const L = area / ms;

    const lambda = rows.length * 1000 / ms;

    const W = rows.reduce(
        (sum, row) => sum + row.ms,
        0,
    ) / rows.length / 1000;

    const predicted = lambda * W;

    const errorPct =
        100 * Math.abs(L - predicted) / predicted;

    const summary = {
        requests: rows.length,
        seconds: ms / 1000,
        L,
        lambda,
        W,
        predicted,
        errorPct,
    };

    report.little = {
        summary,
        samples,
        rows,
    };

    console.table(summary);

    assert.equal(rows.length, 120);

    assert.ok(
        Number.isFinite(errorPct),
    );

    console.log("Little's law measurement completed");
}


async function joint() {

    console.log('\nWeb and DPC integration');

    await sql(`
        UPDATE stock
        SET qty = 2
        WHERE product_id = $1
    `);

    const [order, job] = await Promise.all([

        http(
            '/v1/orders',
            {
                items: [
                    {
                        product_id: product,
                        qty: 1,
                    },
                ],
            },
            201,
            true,
        ),

        submit(1),
    ]);

    const row = await result(job);

    assert.equal(row.state, 'done');

    assert.equal(order.status, 'held');

    const left = await stock();

    assert.equal(left, 0);

    report.joint = {
        webId: order.id,
        dpcId: row.id,
        initial: 2,
        left,
    };

    console.table(report.joint);

    console.log('PASS: shared stock');
}


async function shutdown() {

    console.log('\nGraceful shutdown');

    const batch = n =>
        Promise.all(
            Array.from(
                { length: n },
                () => submit(51, true),
            ),
        );

    const jobs = [
        ...await batch(3),
        ...await batch(20),
    ];

    const m = await metrics();

    assert.equal(m.queue_length, 20);

    assert.equal(m.in_flight, 3);

    const stopping = compose(
        'stop',
        '-t',
        '60',
        'api',
    );

    let code = 0;

    try {

        for (let i = 0; i < 40; i++) {

            await sleep(50);

            const response = await fetch(
                api + '/v1/order-requests',
                {
                    method: 'POST',

                    headers: {
                        Authorization:
                            'Bearer ' + env.API_TOKEN,

                        'Content-Type':
                            'application/json',
                    },

                    body: JSON.stringify({
                        order_id: randomUUID(),
                        product_id: product,
                        qty: 51,
                    }),

                    signal: AbortSignal.timeout(2000),
                },
            );

            const body = await response.json();

            if (response.status === 503) {

                code = 503;

                break;
            }

            if (response.status === 202) {

                jobs.push(body);

            } else {

                assert.equal(response.status, 429);
            }
        }

        await stopping;

        const { rows } = await sql(`
            SELECT
                state,
                reason,
                finished_ms
            FROM order_requests
            WHERE id = ANY($1::uuid[])
        `, [
            jobs.map(job => job.id),
        ]);

        const finished = rows.filter(row =>
            row.state === 'rejected' &&
            row.reason === 'Antifraud limit' &&
            row.finished_ms != null,
        ).length;

        report.shutdown = {
            queued: m.queue_length,
            active: m.in_flight,
            accepted: jobs.length,
            finished,
            code,
        };

        console.table(report.shutdown);

        assert.equal(code, 503);

        assert.equal(finished, jobs.length);

        console.log('PASS: graceful shutdown');

    } finally {

        try {

            await stopping;

        } finally {

            await compose('start', 'api');
        }
    }
}

// Test data

async function prepare() {

    const c = await db.connect();

    try {

        await c.query('BEGIN');

        await c.query(`
            INSERT INTO users (
                id,
                email,
                role
            )
            VALUES ($1, $2, 'customer')
        `, [
            customer,
            customer + '@example.test',
        ]);

        await c.query(`
            INSERT INTO products (
                id,
                title,
                price_minor
            )
            VALUES ($1, 'Lab 1 test', 100)
        `, [product]);

        await c.query(`
            INSERT INTO stock (
                product_id,
                qty
            )
            VALUES ($1, 1)
        `, [product]);

        await c.query('COMMIT');

    } catch (error) {

        await c.query('ROLLBACK');

        throw error;

    } finally {

        c.release();
    }
}

async function cleanup() {

    const c = await db.connect();

    try {

        await c.query('BEGIN');

        await c.query(`
            DELETE FROM shop_orders
            WHERE user_id = $1
        `, [customer]);

        await c.query(`
            DELETE FROM users
            WHERE id = $1
        `, [customer]);

        await c.query(`
            DELETE FROM order_requests
            WHERE product_id = $1
        `, [product]);

        await c.query(`
            DELETE FROM stock
            WHERE product_id = $1
        `, [product]);

        await c.query(`
            DELETE FROM products
            WHERE id = $1
        `, [product]);

        await c.query('COMMIT');

    } catch (error) {

        await c.query('ROLLBACK');

        throw error;

    } finally {

        c.release();
    }
}

async function webRace() {

    const requests = 100;
    const initial = 10;

    const reserved = async () => {

        const { rows } = await sql(`
            SELECT COALESCE(SUM(qty), 0)::int AS units
            FROM order_lines
            WHERE product_id = $1
        `);

        return rows[0].units;
    };

    const before = await reserved();

    await sql(`
        UPDATE stock
        SET qty = $2
        WHERE product_id = $1
    `, [product, initial]);

    async function buy() {

        const r = await fetch(web + '/v1/orders', {

            method: 'POST',

            headers: {
                'Content-Type': 'application/json',
                'X-User-Id': customer,
            },

            body: JSON.stringify({
                items: [
                    {
                        product_id: product,
                        qty: 1,
                    },
                ],
            }),

            signal: AbortSignal.timeout(30000),
        });

        const data = await r.json();

        if (r.status === 201) {
            assert.equal(data.status, 'held');
        }

        if (r.status === 409) {
            assert.equal(data.status, 409);
        }

        return r.status;
    }

    const results = await Promise.allSettled(
        Array.from(
            { length: requests },
            buy,
        ),
    );

    const count = code =>
        results.filter(r =>
            r.status === 'fulfilled' &&
            r.value === code,
        ).length;

    const created = count(201);

    const conflicts = count(409);

    const left = await stock();

    const units = await reserved() - before;

    report.webRace = {
        requests,
        initial,
        created,
        conflicts,
        left,
        units,
        unexpected: requests - created - conflicts,
    };

    console.table(report.webRace);

    assert.equal(created, initial);

    assert.equal(conflicts, requests - initial);

    assert.equal(units, created);

    assert.equal(left, 0);
}
let created = false;

await mkdir('experiments/latest', {
    recursive: true,
});

try {

    const m = await metrics();

    assert.equal(m.workers, 3);

    assert.equal(m.capacity, 20);

    assert.equal(
        m.in_flight + m.queue_length,
        0,
        'Wait for idle API',
    );

    await http(
        '/health',
        undefined,
        200,
        true,
    );

    await prepare();

    created = true;

    await race();

    await little();

    await joint();

    await webRace();

    await shutdown();

    console.log('\nChecks complete');

} finally {

    try {

        if (created) {
            await cleanup();
        }

    } finally {

        await db.end();

        await writeFile(
            'experiments/latest/results.json',
            JSON.stringify(report, null, 2),
        );
    }
}