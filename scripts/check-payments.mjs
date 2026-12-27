import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { setTimeout as sleep } from 'node:timers/promises';

const { Client } = createRequire(new URL('../backend/package.json', import.meta.url))('pg');
const db = new Client({
    host: '127.0.0.1', port: 5433, user: process.env.POSTGRES_USER,
    database: process.env.POSTGRES_DB, password: process.env.POSTGRES_PASSWORD,
});
const base = 'http://127.0.0.1:' + (process.env.NGINX_PORT || '3000');
const bank = 'http://127.0.0.1:' + (process.env.SIM_PORT || '8090');
const product = randomUUID();
const users = [];
const evidence = [];
const markers = [];
const compose = (args, env = {}) => execFileSync('docker', ['compose', ...args], {
    env: { ...process.env, ...env }, encoding: 'utf8', timeout: 90000, maxBuffer: 8 * 1024 * 1024,
});

async function api(path, code, token, body, extra = {}) {
    const headers = { ...extra };
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body) headers['Content-Type'] = 'application/json';
    const r = await fetch(base + path, {
        method: body ? 'POST' : 'GET', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(12000),
    });
    const value = await r.json();
    assert.equal(r.status, code, path + ' ' + r.status + ' ' + (value.detail || ''));
    return { value, headers: r.headers };
}

let manager;

async function account(staff = false) {
    const data = { email: randomUUID() + '@example.com', password: randomUUID() };
    const { value } = await api('/v1/auth/register', 201, null, data);
    users.push(value.id);
    if (staff) await db.query("UPDATE users SET role='manager' WHERE id=$1", [value.id]);
    return (await api('/v1/auth/login', 200, null, data)).value.access_token;
}

async function verifyShipping(id, owner, accepted, operation) {
    const path = '/v1/staff/orders/' + id + '/ship';
    await api(path, 403, owner, {});
    if (!accepted) {
        await api(path, 409, manager, {});
        return 'blocked';
    }
    const stock = async () => (await db.query('SELECT qty FROM stock WHERE product_id=$1', [product])).rows[0].qty;
    const before = await stock();
    const notice = await db.query('SELECT message FROM notifications WHERE operation_id=$1', [operation]);
    assert(notice.rows[0].message.includes('залишилося ' + before + ' шт.'));
    const queue = (await api('/v1/staff/dispatch', 200, manager)).value;
    assert(queue.length === 50 || queue.some(item => item.id === id));
    const ship = () => api(path, 200, manager, {});
    const [first, repeat] = await Promise.all([ship(), ship()]);
    assert.deepEqual(first.value, repeat.value);
    assert.equal(first.value.status, 'shipped');
    assert.equal((await api('/v1/orders/' + id, 200, owner)).value.status, 'shipped');
    assert.equal(await stock(), before);
    const { rows: [result] } = await db.query(`
        SELECT (SELECT count(*)::int FROM notifications WHERE shipped_order_id=$1) AS notices,
               (SELECT count(*)::int FROM outbox_events WHERE order_id=$1 AND event_type='order.shipped') AS events
    `, [id]);
    assert.deepEqual(result, { notices: 1, events: 1 });
    return 'shipped';
}

function simulator(reject) {
    compose(['up', '-d', '--no-deps', '--force-recreate', '--wait', 'external-sim'],
        reject === undefined ? {} : {
            SIM_DELAY_MS: '2000-2000', SIM_ERROR_SHARE: '0',
            SIM_REJECT_SHARE: String(reject), SIM_UNAVAILABLE_SECONDS: '0',
        });
}

async function scenario(owner, other, stage, accepted) {
    const trace = randomUUID().replaceAll('-', '');
    const { value: order } = await api('/v1/orders', 201, owner,
        { items: [{ product_id: product, qty: 1 }] }, { 'Idempotency-Key': randomUUID() });
    const path = '/v1/orders/' + order.id;
    if (stage) {
        const marker = 'faults/' + stage;
        await writeFile(marker, order.id, { flag: 'wx' });
        markers.push(marker);
    }
    const headers = { 'Idempotency-Key': randomUUID(), traceparent: '00-' + trace + '-00f067aa0ba902b7-01' };
    const start = () => api(path + '/payments', 202, owner, {}, headers);
    const [a, b] = await Promise.all([start(), start()]);
    const id = a.value.id;
    assert.equal(b.value.id, id);
    const location = '/v1/operations/' + id;
    assert.equal(a.headers.get('location'), location);
    assert.equal(a.headers.get('retry-after'), '2');
    await api(location, 404, other);
    await api(path + '/cancel', 409, owner, {});
    let current = a;
    const deadline = Date.now() + 110000;
    while (!current.value.result && Date.now() < deadline) {
        await sleep(Number(current.headers.get('retry-after') || 2) * 1000);
        current = await api(location, 200, owner);
    }
    assert.equal(current.value.status, current.value.state);
    assert.equal(current.value.state, accepted ? 'succeeded' : 'failed');
    assert.equal((await start()).value.id, id);
    assert.equal((await api(path, 200, owner)).value.status, accepted ? 'paid' : 'held');
    const effects = await (await fetch(bank + '/effects?key=' + id)).json();
    assert.equal(effects.effects[id].effects, Number(accepted));
    assert.equal(effects.effects[id].result, accepted ? 'accepted' : 'rejected');
    const outcome = accepted ? 'payment.succeeded' : 'payment.failed';
    const limit = Date.now() + 90000;
    let events;
    do {
        events = (await db.query(`
            SELECT id,event_type,published_at,traceparent FROM outbox_events
            WHERE operation_id=$1 AND event_type IN ('payment.requested',$2)`, [id, outcome])).rows;
        if (events.length === 2 && events.every(e => e.published_at)) break;
        await sleep(500);
    } while (Date.now() < limit);
    assert.equal(events.length, 2);
    assert(events.every(e => e.published_at && e.traceparent.split('-')[1] === trace));
    const requested = events.find(e => e.event_type === 'payment.requested');
    const final = events.find(e => e.event_type === outcome);
    assert(requested && final, 'Both outbox events must be published');
    const { rows: [row] } = await db.query(`
        SELECT (SELECT count(*)::int FROM notifications WHERE operation_id=$1) AS notices,
               (SELECT count(*)::int FROM processed_messages m JOIN outbox_events e
                ON m.event_id=e.id WHERE e.operation_id=$1 AND m.handler='payment-acquirer') AS handled,
               (SELECT count(*)::int FROM outbox_events WHERE operation_id=$1
                AND event_type='payment.requested' AND published_at IS NOT NULL) AS published`, [id]);
    assert.deepEqual(row, { notices: 1, handled: 1, published: 1 });
    const logs = compose(['logs', '--no-log-prefix', '--no-color', '--since', '10m', 'publisher', 'worker']);
    const http = compose(['logs', '--no-log-prefix', '--no-color', '--since', '10m', 'app-a', 'app-b']);
    assert(http.includes(trace), 'Trace missing in HTTP logs');
    const records = logs.split(/\r?\n/).filter(line => line.includes(trace) && line.startsWith('{'))
        .map(line => JSON.parse(line)).filter(e => e.operation_id === id);
    const steps = records.map(e => e.stage);
    const faultHits = records.filter(e => e.event === 'fault.hit');
    assert.equal(faultHits.length, stage ? 1 : 0);
    if (stage) {
        assert.equal(faultHits[0].place, stage);
        const target = stage === 'publisher_before_send' ? final : requested;
        assert.equal(faultHits[0].type, target.event_type);
        assert.equal(faultHits[0].event_id, target.id);
    }
    for (const event of [requested, final]) {
        assert(records.some(e => e.stage === 'published' && e.event_id === event.id),
            'Missing publication log for ' + event.event_type);
    }
    for (const name of ['published', 'charging', 'committed', stage].filter(Boolean)) assert(steps.includes(name), name);
    if (stage === 'after_external_before_commit') assert(steps.filter(s => s === 'charging').length >= 2);
    const shipping = await verifyShipping(order.id, owner, accepted, id);
    evidence.push({ shipping, stage: stage || 'decline', id, trace, state: current.value.state,
        effects: effects.effects[id].effects, ...row, steps, faultHits, requested_id: requested.id,
        outcome, outcome_id: final.id, outcome_published: true });
}

console.log('Checking payment.succeeded and fault.hit');
await db.connect();
try {
    await mkdir('faults', { recursive: true });
    const owner = await account();
    const other = await account();
    manager = await account(true);
    await db.query("INSERT INTO products(id,title,price_minor) VALUES($1,'Payment test',45000)", [product]);
    await db.query('INSERT INTO stock(product_id,qty) VALUES($1,3)', [product]);
    try {
        compose(['up', '-d', '--no-deps', '--force-recreate', 'publisher', 'worker'], { FAULTS: 'on' });
        simulator(0);
        await scenario(owner, other, 'publisher_before_send', true);
        await scenario(owner, other, 'after_external_before_commit', true);
        simulator(1);
        await scenario(owner, other, '', false);
    } finally {
        try {
            compose(['up', '-d', '--no-deps', '--force-recreate', 'publisher', 'worker'], { FAULTS: 'off' });
        } finally {
            simulator();
        }
    }
    await mkdir('experiments/latest', { recursive: true });
    await writeFile('experiments/latest/web-payments.json', JSON.stringify(evidence, null, 2));
    console.table(evidence.map(({ stage, state, shipping, effects, notices, handled, outcome_published }) =>
        ({ stage, state, shipping, effects, notices, handled, outcome_published })));
    console.log('PASS Web payments');
} finally {
    for (const file of markers) await rm(file, { force: true });
    try {
        await db.query('BEGIN');
        const pending = await db.query("SELECT id FROM shop_orders WHERE user_id=ANY($1::uuid[]) AND payment_id IS NOT NULL FOR UPDATE", [users]);
        if (!pending.rowCount) {
            await db.query('DELETE FROM shop_orders WHERE user_id=ANY($1::uuid[])', [users]);
            await db.query('DELETE FROM users WHERE id=ANY($1::uuid[])', [users]);
            await db.query('DELETE FROM stock WHERE product_id=$1', [product]);
            await db.query('DELETE FROM products WHERE id=$1', [product]);
        } else console.warn('Unfinished test orders retained', pending.rows);
        await db.query('COMMIT');
    } finally {
        await db.end();
    }
}
