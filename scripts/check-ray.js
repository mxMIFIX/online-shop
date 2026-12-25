const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { createRequire } = require('node:module');
const { resolve } = require('node:path');
const fs = require('node:fs/promises');
const { setTimeout: sleep } = require('node:timers/promises');

process.chdir(resolve(__dirname, '..'));

const { Client } = createRequire(
    resolve('backend/package.json'),
)('pg');

const env = process.env;

const db = new Client({
    host: '127.0.0.1',
    port: 5433,
    database: env.POSTGRES_DB,
    user: env.POSTGRES_USER,
    password: env.POSTGRES_PASSWORD,
    connectionTimeoutMillis: 5000,
    statement_timeout: 15000,
});

const product = randomUUID();
const base = 'http://127.0.0.1:8000';
const fault = 'faults/after_effect_before_ack';

const report = {
    date: new Date(),
    product,
    passed: false,
};

const header = {
    Authorization: 'Bearer ' + env.API_TOKEN,
};

const path = '/v1/order-requests';

const terminal = new Set([
    'done',
    'rejected',
    'failed',
]);

const job = (qty = 1) => ({
    order_id: randomUUID(),
    product_id: product,
    qty,
});

function compose(delay, faults, restore = false) {
    const overrides = restore ? {} : {
        DPC_MODE: 'ray',
        IN_FLIGHT_LIMIT: '3',
        QUEUE_CAPACITY: '20',
        RAY_FAULTS: faults,
        RECEIVER_DELAY_MS: String(delay),
    };

    execFileSync('docker', [
        'compose',
        'up',
        '-d',
        '--wait',
        '--wait-timeout',
        '180',
        'ray-head',
        'ray-worker',
        'api',
    ], {
        stdio: 'inherit',
        env: {
            ...env,
            ...overrides,
        },
    });
}

async function call(route, body, key) {
    const headers = { ...header };

    if (body) {
        headers['Content-Type'] = 'application/json';
    }

    if (key) {
        headers['Idempotency-Key'] = key;
    }

    const response = await fetch(base + route, {
        method: body ? 'POST' : 'GET',
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10000),
    });

    const data = await response.json();

    assert(
        [200, 202, 409, 429].includes(response.status),
        route + ' ' + response.status + ' ' +
        JSON.stringify(data),
    );

    return {
        code: response.status,
        data,
    };
}

async function wait(id) {
    const end = Date.now() + 100000;

    do {
        const { data } = await call(path + '/' + id);

        if (terminal.has(data.state)) {
            return data;
        }

        await sleep(100);
    } while (Date.now() < end);

    throw new Error('Timeout waiting for ' + id);
}

async function one(body, key = randomUUID()) {
    const response = await call(path, body, key);

    assert.equal(response.code, 202);

    assert.equal(
        response.data.id,
        body.order_id,
    );

    return wait(body.order_id);
}

async function stock() {
    const { data } = await call(
        '/v1/stock/' + product,
    );

    assert.equal(data.invariant_ok, true);

    return data.qty;
}

async function effect(id) {
    const result = await db.query(
        'SELECT * FROM order_effects WHERE order_id=$1',
        [id],
    );

    assert.equal(result.rows.length, 1);

    return result.rows[0];
}

async function duplicates() {
    const body = job(2);
    const key = randomUUID();
    const before = await stock();

    const responses = await Promise.all(
        Array.from(
            { length: 12 },
            () => call(path, body, key),
        ),
    );

    for (const response of responses) {
        assert.equal(response.code, 202);
        assert.equal(response.data.id, body.order_id);
    }

    const completed = await wait(body.order_id);

    assert.equal(completed.state, 'done');

    const repeated = await call(path, body, key);

    assert.equal(repeated.code, 202);
    assert.equal(repeated.data.id, body.order_id);

    const changed = await call(
        path,
        { ...body, qty: 3 },
        key,
    );

    assert.equal(changed.code, 409);

    const another = await call(path, job(), key);

    assert.equal(another.code, 409);

    const row = await effect(body.order_id);
    const after = await stock();

    assert.equal(before - after, 2);
    assert.equal(row.deliveries, 1);
    assert.equal(Number(row.paid_minor), 5000);

    report.duplicates = {
        simultaneous: 12,
        unique_ids: 1,
        changed: 409,
        before,
        after,
        row,
    };

    const rejection = await one(job(51));

    assert.equal(rejection.state, 'rejected');
    assert.equal(await stock(), after);

    report.rejection = rejection.reason;

    console.log('PASS idempotency and antifraud');
}

async function crash() {
    const body = job(3);
    const before = await stock();

    await fs.writeFile(
        fault,
        body.order_id,
        { flag: 'wx' },
    );

    let state;

    try {
        state = await one(body);

        await assert.rejects(
            fs.access(fault),
            { code: 'ENOENT' },
        );
    } finally {
        await fs.rm(fault, { force: true });
    }

    const row = await effect(body.order_id);
    const after = await stock();

    assert.equal(state.state, 'done');
    assert.equal(row.decision, 'done');
    assert.equal(row.deliveries, 2);

    assert.notEqual(
        row.first_execution,
        row.last_execution,
    );

    assert.equal(Number(row.paid_minor), 7500);
    assert.equal(Number(state.paid_minor), 7500);
    assert.equal(before - after, 3);

    report.crash = {
        fault: 'after_effect_before_ack',
        before,
        after,
        effects: 1,
        row,
    };

    console.table({
        before,
        after,
        effects: 1,
        deliveries: row.deliveries,
        paid_minor: row.paid_minor,
    });
}

async function benchmark(delay) {
    const warm = await one(job());

    assert.equal(warm.state, 'done');

    const before = await stock();
    const initial = (await call('/metrics')).data;

    assert.equal(initial.receiver_delay_ms, delay);
    assert.equal(initial.ray_enabled, 1);
    assert.equal(initial.in_flight_limit, 3);
    assert.equal(initial.capacity, 20);

    const n = 90;
    const interval = 45;

    const requests = [];
    const samples = [];

    const start = performance.now();

    for (let i = 0; i < n; i++) {
        await sleep(
            Math.max(
                0,
                start + i * interval - performance.now(),
            ),
        );

        const prefix = ((i * 79) % 321)
            .toString(16)
            .padStart(4, '0');

        const body = {
            ...job(),
            order_id: prefix + randomUUID().slice(4),
        };

        requests.push(
            call(path, body, randomUUID())
                .catch(error => ({ error })),
        );

        if (i % 4 === 0) {
            const { data } = await call('/metrics');

            samples.push({
                ms: Math.round(performance.now() - start),
                active: data.in_flight,
                waiting: data.queue_length,
            });
        }
    }

    const responses = await Promise.all(requests);

    for (const response of responses) {
        if (response.error) {
            throw response.error;
        }

        assert([202, 429].includes(response.code));
    }

    const accepted = responses.filter(
        response => response.code === 202,
    );

    assert(accepted.length > 0);

    const states = await Promise.all(
        accepted.map(response => wait(response.data.id)),
    );

    const elapsed = performance.now() - start;
    const after = await stock();

    assert.equal(
        before - after,
        accepted.length,
    );

    assert(
        states.every(
            state =>
                state.state === 'done' &&
                Number(state.paid_minor) === 2500,
        ),
    );

    const times = states
        .map(state =>
            state.finished_ms - state.received_ms,
        )
        .sort((a, b) => a - b);

    const metrics = (await call('/metrics')).data;

    assert(metrics.peak_in_flight <= 3);

    assert(
        samples.every(
            sample =>
                sample.active <= 3 &&
                sample.waiting <= 20,
        ),
    );

    assert.equal(
        metrics.rejected - initial.rejected,
        n - accepted.length,
    );

    const summary = {
        delay,
        sent: n,
        interval,
        done: accepted.length,
        rejected: n - accepted.length,
        fraction429: (n - accepted.length) / n,
        throughput: 1000 * accepted.length / elapsed,
        elapsed,
        p95_ms: times[Math.ceil(times.length * 0.95) - 1],
        peak_active: metrics.peak_in_flight,
        peak_queue: Math.max(
            ...samples.map(sample => sample.waiting),
        ),
    };

    return {
        summary,
        times,
        samples,
    };
}

async function run() {
    assert(
        env.API_TOKEN && env.RAY_SECRET?.length >= 32,
        'Check API_TOKEN and RAY_SECRET',
    );

    await fs.mkdir('faults', { recursive: true });

    await assert.rejects(
        fs.access(fault),
        { code: 'ENOENT' },
    );

    await db.connect();

    let ready = false;

    try {
        const { rows } = await db.query(`
            SELECT count(*)::int AS n
            FROM order_requests
            WHERE state IN ('queued', 'processing')
        `);

        assert.equal(
            rows[0].n,
            0,
            'Wait for active orders',
        );

        await db.query(`
            INSERT INTO products(id, title, price_minor)
            VALUES ($1, 'Ray integration test', 2500)
        `, [product]);

        await db.query(`
            INSERT INTO stock(product_id, qty)
            VALUES ($1, 500)
        `, [product]);

        ready = true;

        compose(0, 'on');

        await duplicates();
        await crash();

        const fast = await benchmark(0);

        compose(500, 'on');

        const slow = await benchmark(500);

        report.runs = [fast, slow];

        console.table(
            report.runs.map(result => result.summary),
        );

        assert(slow.summary.peak_queue > 0);
        assert(slow.summary.rejected > 0);

        report.passed = true;

        await fs.mkdir(
            'experiments/latest',
            { recursive: true },
        );

        await fs.writeFile(
            'experiments/latest/dpc-lab3.json',
            JSON.stringify(report, null, 2),
        );
    } finally {
        try {
            if (ready) {
                compose(0, 'off', true);
            }
        } finally {
            try {
                const pending = await db.query(`
                    SELECT id
                    FROM order_requests
                    WHERE product_id = $1
                    AND state IN ('queued', 'processing')
                `, [product]);

                if (pending.rowCount) {
                    console.warn(
                        'Active test rows preserved',
                        product,
                    );
                } else {
                    await db.query('BEGIN');

                    await db.query(
                        'DELETE FROM order_requests WHERE product_id=$1',
                        [product],
                    );

                    await db.query(
                        'DELETE FROM stock WHERE product_id=$1',
                        [product],
                    );

                    await db.query(
                        'DELETE FROM products WHERE id=$1',
                        [product],
                    );

                    await db.query('COMMIT');
                }
            } finally {
                await db.end();
            }
        }
    }

    console.log('PASS DPC Lab 3');
}

run().catch(error => {
    console.error(error);
    process.exitCode = 1;
});