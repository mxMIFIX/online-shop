import assert from 'node:assert/strict';

import { randomUUID } from 'node:crypto';

import {
    setTimeout as sleep,
} from 'node:timers/promises';

const base = 'http://127.0.0.1:8000';

const product_id =
    '00000000-0000-4000-8000-000000000105';

const stock = '/v1/stock/' + product_id;

const token = process.env.API_TOKEN;

assert.ok(
    token && token !== 'change_me',
    'Check API_TOKEN in .env',
);

async function request(
    path,
    expected,
    body,
    auth = true,
) {

    const headers = {};

    if (auth) {
        headers.Authorization = 'Bearer ' + token;
    }

    if (body) {
        headers['Content-Type'] = 'application/json';
    }

    const r = await fetch(base + path, {

        method: body ? 'POST' : 'GET',

        headers,

        body: JSON.stringify(body),

        signal: AbortSignal.timeout(5000),
    });

    const data = await r.json();

    assert.equal(
        r.status,
        expected,
        path + ' HTTP ' + r.status,
    );

    assert.ok(
        r.headers.get('x-request-id'),
    );

    if (expected >= 400) {

        assert.match(
            r.headers.get('content-type'),
            /^application\/problem\+json/,
        );

        assert.equal(data.status, expected);
    }

    if (expected === 202) {

        assert.equal(data.id, body.order_id);

        assert.equal(data.state, 'queued');

        assert.equal(
            r.headers.get('location'),
            '/v1/order-requests/' + data.id,
        );
    }

    return data;
}

const post = (
    qty,
    status,
    order_id = randomUUID(),
) =>
    request('/v1/order-requests', status, {
        order_id,
        product_id,
        qty,
    });

async function result(id) {

    const path = '/v1/order-requests/' + id;

    for (let i = 0; i < 100; i++) {

        const row = await request(path, 200);

        if (
            ['queued', 'processing'].includes(row.state)
        ) {
            await sleep(100);
            continue;
        }

        for (const k of [
            'queue_ms',
            'processing_ms',
            'delivery_ms',
        ]) {

            assert.ok(
                Number.isFinite(row[k]) && row[k] >= 0,
                k,
            );
        }

        assert.equal(
            (await request(path, 200)).delivered_ms,
            row.delivered_ms,
        );

        return row;
    }

    throw new Error('Timeout: ' + id);
}

const health = await request(
    '/health',
    200,
    undefined,
    false,
);

assert.equal(health.instance, 'api');

console.log('PASS: service health');

await request(stock, 401, undefined, false);

console.log('PASS: authorization');

await request(
    '/v1/order-requests/' + randomUUID(),
    404,
);

console.log('PASS: missing request');

await post(0, 422);

console.log('PASS: quantity validation');

const before = await request(stock, 200);

assert.ok(
    before.qty > 0,
    'Mouse Pad out of stock',
);

const id = randomUUID();

await post(1, 202, id);

console.log('PASS: asynchronous acceptance');

const order = await result(id);

assert.equal(order.state, 'done');

assert.equal(order.paid_minor, '45000');

console.log('PASS: successful processing');

await post(1, 409, id);

console.log('PASS: duplicate order protection');

const rejected = await result(
    (await post(51, 202)).id,
);

assert.equal(rejected.state, 'rejected');

assert.equal(
    rejected.reason,
    'Antifraud limit',
);

console.log('PASS: antifraud rejection');

const after = await request(stock, 200);

assert.equal(after.qty, before.qty - 1);

assert.equal(after.invariant_ok, true);

console.log('PASS: stock invariant');

console.log('PASS: monotonic timestamps');

console.log('PASS: first delivery timestamp');

const m = await request(
    '/metrics',
    200,
    undefined,
    false,
);

assert.ok(
    m.samples >= 2 &&
    Number.isFinite(m.latency_ms.p95) &&
    m.latency_ms.p95 >= 0,
);

console.log('PASS: metrics');

console.table({
    before: before.qty,
    after: after.qty,
    order: order.state,
    antifraud: rejected.state,
    workers: m.workers,
    capacity: m.capacity,
});

const shortId = randomUUID().replaceAll('-', '').slice(0, 12);
const shortReply = await fetch(base + '/v1/order-requests', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ order_id: shortId, product_id, qty: 51 }),
});
assert.equal(shortReply.status, 202);
const normalized = (await shortReply.json()).id;
assert.equal(normalized, shortId.slice(0, 8) + '-' + shortId.slice(8) + '-4000-8000-c13000000000');
assert.equal(shortReply.headers.get('location'), '/v1/order-requests/' + normalized);
assert.equal((await result(normalized)).state, 'rejected');
console.log('PASS: StarStore DPC API');