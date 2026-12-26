import { loginCustomers } from './test-customers.mjs';
let tokens;
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, writeFile, unlink } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

const require = createRequire(new URL('../backend/package.json', import.meta.url));
const { Pool } = require('pg');
const env = process.env;
const crash = process.argv.includes('--fault');
const fault = 'after_commit_before_response';
const flag = 'faults/' + fault;
const docker = (...args) => promisify(execFile)('docker', ['compose', ...args], { timeout: 30000 });
const url = port => 'http://127.0.0.1:' + port;
const a = url(8001);
const b = url(8002);
const gateway = url(env.NGINX_PORT || 3000);
const db = new Pool({
    host: '127.0.0.1', port: 5433, database: env.POSTGRES_DB,
    user: env.POSTGRES_USER, password: env.POSTGRES_PASSWORD,
    connectionTimeoutMillis: 5000, statement_timeout: 30000,
});
const users = Array.from({ length: 1000 }, () => randomUUID());
const product = randomUUID();
const report = { date: new Date().toISOString(), product };
const payload = (qty = 1) => ({ items: [{ product_id: product, qty }] });

async function post(base, user, key, body = payload(), timeout = 60000) {
    const headers = { 'Content-Type': 'application/json', Authorization: tokens.get(user) };
    if (key) headers['Idempotency-Key'] = key;
    const r = await fetch(base + '/v1/orders', {
        method: 'POST', headers, body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeout),
    });
    return {
        status: r.status, body: await r.json(),
        server: r.headers.get('x-instance-id'),
        replay: r.headers.get('idempotency-replayed'),
        location: r.headers.get('location'),
    };
}

async function transaction(fn) {
    const c = await db.connect();
    try {
        await c.query('BEGIN');
        await fn(c);
        await c.query('COMMIT');
    } catch (error) {
        await c.query('ROLLBACK');
        throw error;
    } finally {
        c.release();
    }
}

async function setup() {
    await transaction(async c => {
        await c.query("INSERT INTO users(id,email,role) SELECT id,id::text || '@example.test','customer' FROM unnest($1::uuid[]) AS t(id)", [users]);
        await c.query("INSERT INTO products(id,title,price_minor) VALUES ($1,'StarStore concurrency test',100)", [product]);
        await c.query('INSERT INTO stock(product_id,qty) VALUES ($1,100)', [product]);
    });
}

async function cleanup() {
    await transaction(async c => {
        await c.query('DELETE FROM shop_orders WHERE user_id = ANY($1::uuid[])', [users]);
        await c.query('DELETE FROM idempotency_keys WHERE user_id = ANY($1::uuid[])', [users]);
        await c.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [users]);
        await c.query('DELETE FROM stock WHERE product_id = $1', [product]);
        await c.query('DELETE FROM products WHERE id = $1', [product]);
    });
}

async function snapshot() {
    const { rows } = await db.query(`
        SELECT s.qty AS remaining, count(l.order_id)::int AS orders,
               coalesce(sum(l.qty),0)::int AS reserved
        FROM stock s LEFT JOIN order_lines l ON l.product_id=s.product_id
        WHERE s.product_id=$1 GROUP BY s.qty
    `, [product]);
    return rows[0];
}

async function race() {
    const start = performance.now();
    const responses = await Promise.allSettled(users.map(id => post(gateway, id, randomUUID())));
    const stats = { buyers: users.length, initial: 100, created: 0, conflicts: 0,
        unexpected: 0, 'app-a': 0, 'app-b': 0 };
    for (const r of responses) {
        if (r.status === 'rejected') {
            stats.unexpected++;
            continue;
        }
        const { status, server, body } = r.value;
        if (server === 'app-a' || server === 'app-b') stats[server]++;
        if (status === 201 && body.id) stats.created++;
        else if (status === 409 && /insufficient stock/i.test(body.detail)) stats.conflicts++;
        else stats.unexpected++;
    }
    const state = await snapshot();
    report.race = { ...stats, ...state, durationMs: Math.round(performance.now() - start) };
    console.table(report.race);
    assert.equal(stats.unexpected, 0);
    assert.equal(stats.created, 100);
    assert.equal(stats.conflicts, 900);
    assert.equal(stats['app-a'] + stats['app-b'], 1000);
    assert.ok(stats['app-a'] && stats['app-b']);
    assert.deepEqual(state, { remaining: 0, orders: 100, reserved: 100 });
}

async function replayTest() {
    const key = randomUUID();
    const missing = await post(a, users[0], null);
    assert.equal(missing.status, 400);
    const first = await post(a, users[0], key);
    assert.equal(first.status, 201);
    assert.equal(first.replay, 'false');
    assert.equal(first.location, '/v1/orders/' + first.body.id);
    const repeated = await post(b, users[0], key, { items: [{ qty: 1, product_id: product }] });
    assert.equal(repeated.status, 201);
    assert.equal(repeated.replay, 'true');
    assert.equal(repeated.location, first.location);
    assert.deepEqual(repeated.body, first.body);
    const changed = await post(b, users[0], key, payload(2));
    assert.equal(changed.status, 422);
    const another = await post(b, users[1], key);
    assert.equal(another.status, 201);
    assert.notEqual(another.body.id, first.body.id);
    assert.deepEqual(await snapshot(), { remaining: 98, orders: 2, reserved: 2 });
    report.replay = { missing: missing.status, first: first.status, repeated: repeated.status,
        changed: changed.status, separateUsers: true, sameBody: true, sameLocation: true };
    console.table(report.replay);
}

async function busyTest() {
    const key = randomUUID();
    const c = await db.connect();
    let pending;
    let conflict;
    try {
        await c.query('BEGIN');
        await c.query('SELECT qty FROM stock WHERE product_id=$1 FOR UPDATE', [product]);
        pending = post(a, users[2], key).catch(error => ({ error }));
        const deadline = Date.now() + 5000;
        while (true) {
            const { rows } = await c.query(`
                SELECT EXISTS (SELECT FROM pg_stat_activity
                    WHERE pg_backend_pid() = ANY(pg_blocking_pids(pid))) AS waiting
            `);
            if (rows[0].waiting) break;
            assert.ok(Date.now() < deadline, 'First request did not reach stock lock');
            await sleep(30);
        }
        conflict = await post(b, users[2], key, payload(), 4000);
    } finally {
        try { await c.query('ROLLBACK'); }
        finally { c.release(); if (pending) await pending; }
    }
    const first = await pending;
    if (first.error) throw first.error;
    assert.equal(first.status, 201);
    assert.equal(conflict.status, 409);
    assert.match(conflict.body.detail, /already being processed/i);
    const retry = await post(b, users[2], key);
    assert.deepEqual(retry.body, first.body);
    assert.deepEqual(await snapshot(), { remaining: 97, orders: 3, reserved: 3 });
    report.busy = { concurrent: conflict.status, afterCommit: retry.status, sameOrder: true };
    console.table(report.busy);
}

async function faultTest() {
    const { stdout } = await docker('exec', '-T', 'app-a', 'printenv', 'FAULTS');
    assert.equal(stdout.trim(), 'on', 'Enable FAULTS for app-a');
    const key = randomUUID();
    await mkdir('faults', { recursive: true });
    const since = new Date(Date.now() - 1000).toISOString();
    await writeFile(flag, '', { flag: 'wx' });
    try {
        const response = await post(a, users[3], key, payload(), 10000).catch(error => {
            if (!(error instanceof TypeError)) throw error;
            return null;
        });
        assert.equal(response, null, 'Expected connection loss on app-a');
    } finally {
        await unlink(flag).catch(e => { if (e.code !== 'ENOENT') throw e; });
    }
    const { rows } = await db.query('SELECT response_body FROM idempotency_keys WHERE user_id=$1 AND "key"=$2', [users[3], key]);
    assert.equal(rows.length, 1);
    const repeat = await post(b, users[3], key);
    assert.equal(repeat.status, 201);
    assert.equal(repeat.server, 'app-b');
    assert.equal(repeat.replay, 'true');
    assert.deepEqual(repeat.body, rows[0].response_body);
    assert.deepEqual(await snapshot(), { remaining: 96, orders: 4, reserved: 4 });
    await health(a, 'app-a', 45000);
    const logs = await docker('logs', '--since', since, '--no-log-prefix', 'app-a');
    const line = (logs.stdout + logs.stderr).split('\n').find(s => s.includes('fault.hit') && s.includes(fault));
    assert.ok(line, 'Missing fault.hit');
    report.fault = { place: fault, retryServer: repeat.server, order: repeat.body.id,
        replayed: true, stockBefore: 97, stockAfter: 96, recovered: true };
    console.table(report.fault);
}

async function health(base, expected, timeout = 12000) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
        const data = await fetch(base + '/health', { signal: AbortSignal.timeout(1500) })
            .then(r => r.json()).catch(() => null);
        if (data?.status === 'ok' && (!expected || data.instance === expected)) return;
        await sleep(400);
    }
    throw new Error('Not healthy: ' + base);
}

let ready = false;
try {
    await Promise.all([health(a, 'app-a'), health(b, 'app-b'), health(gateway)]);
    await db.query('SELECT response_body FROM idempotency_keys LIMIT 0');
    await setup();
    ready = true;
    tokens = await loginCustomers(db, users);
    await race();
    await db.query('UPDATE stock SET qty=100 WHERE product_id=$1', [product]);
    await db.query('DELETE FROM shop_orders WHERE user_id=ANY($1::uuid[])', [users]);
    await replayTest();
    await busyTest();
    if (crash) await faultTest();
    report.passed = true;
} finally {
    try {
        if (ready) await cleanup();
    } finally {
        await db.end();
    }
}
await mkdir('experiments/latest', { recursive: true });
const file = crash ? 'web-lab2.json' : 'web-lab2-basic.json';
await writeFile('experiments/latest/' + file, JSON.stringify(report, null, 2));
console.log('PASS:', file);
