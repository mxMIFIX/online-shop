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

async function account() {
    const data = { email: randomUUID() + '@example.com', password: randomUUID() };
    const { value } = await api('/v1/auth/register', 201, null, data);
    users.push(value.id);
    return (await api('/v1/auth/login', 200, null, data)).value.access_token;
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
        const marker = 'faults/' + stage + '-' + order.id;
        markers.push(marker);
        await writeFile(marker, '', { flag: 'wx' });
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
    assert.equal(current.value.state, accepted ? 'succeeded' : 'failed');
    assert.equal((await start()).value.id, id);
    assert.equal((await api(path, 200, owner)).value.status, accepted ? 'paid' : 'held');
    const effects = await (await fetch(bank + '/effects?key=' + id)).json();
    assert.equal(effects.effects[id].effects, Number(accepted));
    assert.equal(effects.effects[id].result, accepted ? 'accepted' : 'rejected');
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
    const steps = logs.split(/\r?\n/).filter(line => line.includes(trace) && line.startsWith('{'))
        .map(line => JSON.parse(line).stage);
    for (const name of ['published', 'charging', 'committed', stage].filter(Boolean)) assert(steps.includes(name), name);
    if (stage === 'after_external_before_commit') assert(steps.filter(s => s === 'charging').length >= 2);
    evidence.push({ stage: stage || 'decline', id, trace, state: current.value.state,
        effects: effects.total_effects, ...row, steps });
}

await db.connect();
try {
    await mkdir('faults', { recursive: true });
    const owner = await account();
    const other = await account();
    await db.query("INSERT INTO products(id,title,price_minor) VALUES($1,'Payment test',45000)", [product]);
    await db.query('INSERT INTO stock(product_id,qty) VALUES($1,3)', [product]);
    try {
        simulator(0);
        await scenario(owner, other, 'publisher_before_send', true);
        await scenario(owner, other, 'after_external_before_commit', true);
        simulator(1);
        await scenario(owner, other, '', false);
    } finally {
        simulator();
    }
    await mkdir('experiments/latest', { recursive: true });
    await writeFile('experiments/latest/web-payments.json', JSON.stringify(evidence, null, 2));
    console.table(evidence.map(({ stage, state, effects, notices, handled, published }) =>
        ({ stage, state, effects, notices, handled, published })));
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
