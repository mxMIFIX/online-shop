import assert from 'node:assert/strict';

import { randomUUID } from 'node:crypto';

import {
    setTimeout as sleep,
} from 'node:timers/promises';

import {
    mkdir,
    writeFile,
} from 'node:fs/promises';

const token = process.env.API_TOKEN;

assert.ok(
    token && token !== 'change_me',
    'Check API_TOKEN',
);

const base = 'http://127.0.0.1:8000';

const product_id =
    '00000000-0000-4000-8000-000000000105';

const clients = 8;
const duration = 10000;

const headers = {
    Authorization: 'Bearer ' + token,
};

const ids = [];
const samples = [];

let refused = 0;

async function get(path, auth = false) {

    const r = await fetch(base + path, {
        headers: auth ? headers : {},
        signal: AbortSignal.timeout(5000),
    });

    assert.equal(
        r.status,
        200,
        path + ' HTTP ' + r.status,
    );

    return r.json();
}

async function send() {

    const order_id = randomUUID();

    const r = await fetch(
        base + '/v1/order-requests',
        {
            method: 'POST',

            headers: {
                ...headers,
                'Content-Type': 'application/json',
            },

            body: JSON.stringify({
                order_id,
                product_id,
                qty: 51,
            }),

            signal: AbortSignal.timeout(5000),
        },
    );

    const data = await r.json();

    if (r.status === 429) {

        assert.equal(
            r.headers.get('retry-after'),
            '1',
        );

        assert.equal(data.status, 429);

        refused++;

        return;
    }

    assert.equal(r.status, 202);

    assert.equal(data.id, order_id);

    ids.push(order_id);
}

const metrics = () =>
    get('/metrics');

const stock = () =>
    get('/v1/stock/' + product_id, true);

const before = await stock();

const initial = await metrics();

const {
    capacity,
    workers,
} = initial;

assert.equal(
    initial.queue_length + initial.in_flight,
    0,
    'Wait for idle API',
);

console.log('Filling queue...');

const deadline = performance.now() + 5000;

while ((await metrics()).queue_length < capacity) {

    assert.ok(
        performance.now() < deadline,
        'Cannot fill queue',
    );

    await Promise.all(
        Array.from(
            { length: clients },
            send,
        ),
    );
}

const warmup = {
    accepted: ids.length,
    refused,
};

console.log('Starting load test...');

const start = performance.now();

const elapsed = () =>
    performance.now() - start;

async function client() {

    while (elapsed() < duration) {

        await send();

        await sleep(60);
    }
}

async function monitor() {

    while (elapsed() < duration) {

        const m = await metrics();

        assert.ok(
            m.queue_length <= capacity &&
            m.in_flight <= workers,
        );

        const t = performance.now();

        const health = await get('/health');

        const ms = performance.now() - t;

        assert.equal(health.status, 'ok');

        samples.push({
            queue: m.queue_length,
            active: m.in_flight,
            ms,
        });

        await sleep(50);
    }
}

await Promise.all([
    ...Array.from(
        { length: clients },
        client,
    ),
    monitor(),
]);

const actualMs = Math.round(elapsed());

console.log('Waiting for remaining requests...');

const timeout = performance.now() + 30000;

let end = await metrics();

while (end.in_flight || end.queue_length) {

    assert.ok(
        performance.now() < timeout,
        'Drain timeout',
    );

    await sleep(100);

    end = await metrics();
}

assert.equal(
    end.rejected - initial.rejected,
    refused,
);

for (const id of ids) {

    const row = await get(
        '/v1/order-requests/' + id,
        true,
    );

    assert.equal(row.state, 'rejected');

    assert.equal(
        row.reason,
        'Antifraud limit',
    );
}

const after = await stock();

assert.equal(after.qty, before.qty);

assert.equal(after.invariant_ok, true);

function stats(rows) {

    const a = rows
        .map(s => s.ms)
        .sort((x, y) => x - y);

    const p = n =>
        a[Math.ceil(n * a.length / 100) - 1]
        ?? null;

    return {
        count: a.length,
        p50: p(50),
        p95: p(95),
        p99: p(99),
    };
}

const all = stats(samples);

const full = stats(
    samples.filter(
        s => s.queue === capacity,
    ),
);

const summary = {
    workers,
    capacity,
    clients,
    actualMs,
    accepted: ids.length - warmup.accepted,
    refused: refused - warmup.refused,
    stockBefore: before.qty,
    stockAfter: after.qty,
};

console.table(summary);

console.table({
    all,
    full,
});

await mkdir('experiments/latest', {
    recursive: true,
});

await writeFile(
    'experiments/latest/dpc-load-result.json',
    JSON.stringify({
        summary,
        warmup,
        all,
        full,
        samples,
    }, null, 2),
);

assert.ok(
    summary.refused > 0,
    'No HTTP 429',
);

assert.ok(
    full.count >= 30,
    'Too few full queue samples',
);

assert.ok(
    full.p95 <= 100 && all.p95 <= 100,
    'Health p95 exceeds 100 ms',
);

console.log('PASS: DPC overload');