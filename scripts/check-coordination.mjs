import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

const { Client } = createRequire(new URL('../backend/package.json', import.meta.url))('pg');
const db = new Client({
    host: '127.0.0.1', port: 5433, database: process.env.POSTGRES_DB,
    user: process.env.POSTGRES_USER, password: process.env.POSTGRES_PASSWORD,
});
const run = promisify(execFile);
const docker = async (...args) => (await run('docker', args, { timeout: 45000 })).stdout.trim();
const report = { started: new Date().toISOString(), ttl: 5, cases: [] };
const base = 'http://127.0.0.1:8000/v1/';
assert(process.env.API_TOKEN, 'API_TOKEN missing');

async function get(path, scope, after) {
    const url = new URL(base + path);
    url.searchParams.set('scope', scope);
    if (after) url.searchParams.set('after', after);
    const res = await fetch(url, {
        headers: { Authorization: 'Bearer ' + process.env.API_TOKEN },
        signal: AbortSignal.timeout(5000),
    });
    assert.equal(res.status, 200, await res.clone().text());
    return res.json();
}

async function history(scope) {
    const records = [];
    let after;
    do {
        const page = await get('history', scope, after);
        records.push(...page.items);
        after = page.next;
    } while (after);
    return records;
}

async function until(label, check) {
    const end = performance.now() + 35000;
    do {
        const result = await check();
        if (result) return result;
        await sleep(250);
    } while (performance.now() < end);
    throw new Error('Timeout: ' + label);
}

async function owner(scope, name) {
    return until(name + ' registered', async () => {
        const role = await get('coordinator', scope);
        return role.registered && role.owner === name && role;
    });
}

function verify(records, unsafe) {
    let generation = 0n;
    let clock = 0n;
    let current;
    const orders = new Set();
    let stale = 0;
    let duplicates = 0;
    for (const row of records) {
        const token = BigInt(row.generation);
        assert.equal(BigInt(row.clock), (clock > BigInt(row.sent) ? clock : BigInt(row.sent)) + 1n);
        clock = BigInt(row.clock);
        if (row.action === 'register' && row.accepted) {
            assert(token > generation);
            generation = token;
            current = row.owner;
        }
        assert.equal(BigInt(row.current_generation), generation);
        if (row.action !== 'include' || !row.accepted) continue;
        if (token !== generation || current !== row.owner) stale++;
        if (orders.has(row.order_id)) duplicates++;
        orders.add(row.order_id);
    }
    assert.equal(stale, unsafe ? 1 : 0);
    assert.equal(duplicates, unsafe ? 1 : 0);
    return { stale, duplicates };
}

async function scenario(mode) {
    const scope = 'test-' + randomUUID().replaceAll('-', '');
    const fixture = randomUUID();
    const unsafe = mode === 'unsafe';
    const a = scope + '-a';
    const b = scope + '-b';
    const data = { mode, scope, fixture };
    report.cases.push(data);
    const start = (name, worker) => docker('compose', 'run', '--no-deps', '-d', '--name', name,
        '-e', 'SHIPMENT_SCOPE=' + scope, 'coordinator-' + worker);
    await db.query('INSERT INTO shipment_roles(scope,fixture,fenced) VALUES ($1,$2,$3)',
        [scope, fixture, !unsafe]);
    let paused = false;
    try {
        await start(a, 'a');
        const first = await owner(scope, 'coordinator-a');
        await until('wave prepared', async () => (await docker('logs', a)).includes('wave.prepared'));
        await start(b, 'b');
        await sleep(6000);
        const renewed = await get('coordinator', scope);
        assert(renewed.registered && renewed.owner === first.owner && renewed.generation === first.generation,
            'Lease did not survive the initial 6 seconds');
        if (mode === 'stop') {
            await docker('stop', '-t', '2', a);
        } else {
            await docker('pause', a);
            paused = true;
        }
        const since = performance.now();
        const second = await owner(scope, 'coordinator-b');
        data.transition_ms = Math.round(performance.now() - since);
        assert(BigInt(second.generation) > BigInt(first.generation));
        await until('B included order', async () => (await history(scope)).some(row =>
            row.owner === second.owner && row.action === 'include' && row.accepted));
        if (paused) {
            await sleep(Math.max(0, 6000 - (performance.now() - since)));
            await db.query('UPDATE shipment_roles SET released=true WHERE scope=$1', [scope]);
            await docker('unpause', a);
            paused = false;
            data.pause_ms = Math.round(performance.now() - since);
            assert(data.pause_ms > report.ttl * 1000);
            const stale = await until('old write', async () => (await history(scope)).find(row =>
                row.action === 'include' && row.owner === first.owner && row.generation === first.generation));
            assert.equal(stale.accepted, unsafe);
            assert.equal(stale.reason, unsafe ? 'included' : 'stale');
        }
        if (mode === 'protected') {
            const future = (BigInt(second.generation) + 1n).toString();
            const test = await db.query('SELECT * FROM shipment_apply($1,$2,$3,$4,$5,$6)',
                [scope, second.owner, future, 1, fixture, randomUUID()]);
            assert.equal(test.rows[0].accepted, false);
            assert.equal(test.rows[0].reason, 'unregistered');
        }
        data.history = await history(scope);
        data.checks = verify(data.history, unsafe);
        data.serverCheck = await get('history/check', scope);
        assert.equal(data.serverCheck.ok, !unsafe);
        assert(data.serverCheck.records >= data.history.length);
        data.items = (await db.query('SELECT * FROM shipment_items WHERE scope=$1', [scope])).rows;
        const accepted = data.history.filter(row => row.action === 'include' && row.accepted);
        assert.equal(data.items.length, unsafe ? 2 : 1);
        assert.equal(accepted.length, data.items.length);
        for (const row of data.items) {
            assert.equal(row.order_id, fixture);
            assert(accepted.some(h => h.wave_id === row.wave_id && h.generation === row.generation));
        }
        console.table(data.history.map(({ action, owner, generation, current_generation, reason, clock }) =>
            ({ action, owner, generation, current_generation, reason, clock })));
        console.log('PASS', mode, 'transition ms', data.transition_ms, 'waves', data.items.length, data.checks);
    } finally {
        if (paused) await docker('unpause', a).catch(() => {});
        data.logs = {};
        for (const name of [a, b]) {
            data.logs[name] = await docker('logs', name).catch(() => '');
            await docker('rm', '-f', name).catch(() => {});
        }
    }
}

await mkdir('experiments/latest', { recursive: true });
await db.connect();
try {
    report.live = await until('live role', async () => {
        const role = await get('coordinator', 'live');
        return role.registered && role;
    });
    console.log('PASS live', report.live);
    for (const mode of ['stop', 'protected', 'unsafe']) await scenario(mode);
    report.liveChecks = verify(await history('live'), false);
    report.passed = true;
    console.log('PASS DPC coordination');
} catch (e) {
    report.error = e.message;
    for (const logs of Object.values(report.cases.at(-1)?.logs ?? {})) console.error(logs.slice(-1000));
    throw e;
} finally {
    await db.end();
    await writeFile('experiments/latest/dpc-coordination.json', JSON.stringify(report, null, 2));
}
