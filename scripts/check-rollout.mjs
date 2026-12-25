import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdir, writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { request } from 'node:http';
import { createRequire } from 'node:module';

const base = 'http://127.0.0.1:' + (process.env.NGINX_PORT || '3000');
const direct = { a: 'http://127.0.0.1:8001', b: 'http://127.0.0.1:8002' };
const old = 'starstore-backend:lab5';
const current = 'starstore-backend:local';
const evidence = { started: new Date().toISOString(), compatibility: [], phases: [], releases: [] };
const catalog = '/v1/products?limit=3';
const timeout = 3500;

function command(program, args, options = {}) {
    return new Promise((resolve, reject) => {
        const child = spawn(program, args, {
            env: { ...process.env, ...options.env },
            stdio: ['pipe', 'pipe', 'pipe'], timeout: 180000,
        });
        let text = '';
        let error = '';
        child.stdout.on('data', chunk => { text += chunk; });
        child.stderr.on('data', chunk => { error += chunk; });
        child.stdin.on('error', () => {});
        child.stdin.end(options.input);
        child.on('error', reject);
        child.on('close', code => {
            if (code === 0) resolve(text);
            else reject(new Error((error || text || program + ' failed ' + code).slice(-2500)));
        });
    });
}

const dc = (args, options) => command('docker', ['compose', ...args], options);
const variants = mode => command(process.execPath, ['--env-file=.env', 'scripts/variants.mjs', mode]);

async function prepareOld() {
    try {
        await command('docker', ['image', 'inspect', old, '--format', '{{.Id}}']);
    } catch {
        const archive = spawnSync('git', ['archive', '--format=tar', 'lab5'], { maxBuffer: 80000000 });
        assert.equal(archive.status, 0, 'Missing lab5 tag and lab5 image');
        await command('docker', ['build', '-t', old, '-f', 'backend/Dockerfile', '-'], { input: archive.stdout });
    }
    const ids = await command('docker', ['image', 'inspect', old, current, '--format', '{{.Id}}']);
    const [a, b] = ids.trim().split(/\r?\n/);
    assert(a && b && a !== b, 'The lab5 and current image must differ');
    evidence.images = { old: a, current: b };
}

async function get(url) {
    const response = await fetch(url, { signal: AbortSignal.timeout(timeout), headers: { Connection: 'close' } });
    const body = await response.json();
    return { status: response.status, instance: response.headers.get('x-instance-id'),
        version: response.headers.get('x-release'), body };
}

async function until(task, ms = 25000) {
    const limit = Date.now() + ms;
    let last;
    do {
        try {
            const result = await task();
            if (result) return result;
        } catch (err) { last = err; }
        await sleep(100);
    } while (Date.now() < limit);
    throw last ?? new Error('Timed out waiting for service');
}

async function route(pool) {
    if (!['backend', 'replica_a', 'replica_b', '$canary_pool'].includes(pool)) throw new Error('Invalid pool');
    const file = '/etc/nginx/starstore-route.inc';
    if (pool === 'backend') {
        await dc(['exec', '-T', 'nginx', 'rm', '-f', file]);
    } else {
        await dc(['exec', '-T', 'nginx', 'tee', file], { input: 'set $web_pool ' + pool + ';\n' });
    }
    await dc(['exec', '-T', 'nginx', 'nginx', '-t']);
    await dc(['exec', '-T', 'nginx', 'nginx', '-s', 'reload']);
    await sleep(700);
    if (pool.startsWith('replica_')) {
        const expected = 'app-' + pool.at(-1);
        await until(async () => {
            const result = await get(base + catalog);
            return result.status === 200 && result.instance === expected;
        });
    }
}

async function deploy(id, image) {
    const env = { ['WEB_' + id.toUpperCase() + '_IMAGE']: image };
    await dc(['up', '-d', '--no-build', '--no-deps', '--force-recreate', '--wait', '--wait-timeout', '75', 'app-' + id], { env });
    const result = await get(direct[id] + catalog);
    assert.equal(result.status, 200);
    assert.equal(result.version, image === old ? null : '6', 'Wrong image on app-' + id);
    await sleep(5500);
    evidence.releases.push({ id, image, at: new Date().toISOString() });
    console.log('PASS app-' + id, image);
}

async function waitForGateways() {
    const probe = `
import time
from urllib.request import build_opener, ProxyHandler

http = build_opener(ProxyHandler({}))
deadline = time.monotonic() + 120
stable = 0
while True:
    failures = []
    for name in ("gateway-a", "gateway-b"):
        try:
            with http.open("http://" + name + ":8080/ready", timeout=2) as reply:
                if reply.status != 200 or reply.read().decode().strip() != name:
                    failures.append(name + ": unexpected readiness response")
        except OSError as error:
            failures.append(name + ": " + str(error))
    stable = 0 if failures else stable + 1
    if stable >= 3:
        break
    if time.monotonic() >= deadline:
        raise SystemExit("Gateway readiness timeout: " + (", ".join(failures) or "unstable"))
    time.sleep(1)
`;
    console.log('Waiting for gateway-a and gateway-b');
    await dc(['exec', '-T', 'gateway-b', 'python', '-B', '-'], { input: probe });
    console.log('PASS both gateways ready');
}

async function compatibility() {
    await variants('off');
    const result = await variants('check');
    assert(result.includes('PASS old requests'));
    evidence.compatibility.push(result.trim());
    console.log('PASS previous HTTP client');
    await waitForGateways();
    await dc(['stop', 'publisher']);
    try {
        const child = spawn('docker', ['compose', 'exec', '-T', 'gateway-b', 'python', '-Bu', 'check_live.py', '--upgrade'],
            { stdio: ['ignore', 'pipe', 'inherit'], timeout: 240000 });
        const done = new Promise((resolve, reject) => {
            child.once('error', reject);
            child.once('close', resolve);
        });
        for await (const line of createInterface({ input: child.stdout, crlfDelay: Infinity })) {
            console.log(line);
            evidence.compatibility.push(line);
            if (line === 'START_PUBLISHER') await dc(['start', 'publisher']);
            if (line === 'UPGRADE_GATEWAY_A') {
                await dc(['up', '-d', '--no-deps', '--no-build', '--force-recreate', '--wait', 'gateway-a']);
            }
        }
        assert.equal(await done, 0, 'Gateway compatibility failed');
        assert(evidence.compatibility.some(line => line.startsWith('PASS 1012')));
    } finally {
        await dc(['start', 'publisher']);
    }
}

async function drain() {
    await route('replica_b');
    const data = JSON.stringify({ email: randomUUID() + '@example.com', password: 'invalid-test-1234' });
    const req = request(direct.a + '/v1/auth/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) },
        signal: AbortSignal.timeout(18000),
    });
    const completed = new Promise(resolve => {
        req.on('response', res => {
            res.resume();
            res.on('end', () => resolve(res.statusCode));
        });
        req.on('error', () => resolve(-1));
    });
    req.write(data.slice(0, -1));
    let stopping;
    try {
        await until(async () => (await get(direct.a + '/ready')).body.active > 0, 6000);
        stopping = dc(['stop', '-t', '28', 'app-a']);
        const ready = await until(async () => {
            const result = await get(direct.a + '/ready');
            return result.status === 503 && result;
        }, 10000);
        const rejected = await get(direct.a + catalog);
        req.end(data.slice(-1));
        const previous = await completed;
        assert.equal(rejected.status, 503);
        assert.equal(previous, 401, 'Expected a completed invalid login');
        assert.equal(ready.body.ready, false);
        evidence.drain = { readiness: ready.status, newRequest: rejected.status, startedLogin: previous };
        console.log('PASS SIGTERM', evidence.drain);
    } finally {
        req.destroy();
        if (stopping) await stopping;
        await dc(['up', '-d', '--no-build', '--no-deps', '--wait', 'app-a']);
        await route('backend');
    }
}

let phase = 'initial';
let running = true;
const stats = new Map();
async function load() {
    let index = 0;
    while (running) {
        const label = phase;
        if (!stats.has(label)) stats.set(label, { phase: label, total: 0, errors: 0, expected: 0, a: 0, b: 0 });
        const group = stats.get(label);
        group.total++;
        const invalid = ++index % 20 === 0;
        try {
            const result = await get(base + (invalid ? '/v1/products?limit=0' : catalog));
            if (result.instance === 'app-a') group.a++;
            if (result.instance === 'app-b') group.b++;
            if (invalid && result.status === 422) group.expected++;
            else if (invalid || result.status !== 200 || !Array.isArray(result.body.items)) group.errors++;
        } catch { group.errors++; }
        await sleep(45);
    }
}

async function rolling() {
    await route('replica_b');
    await deploy('a', old);
    await route('replica_a');
    await deploy('b', old);
    await route('backend');
    const start = performance.now();
    const jobs = [load(), load()];
    try {
        await sleep(2000);
        phase = 'update-a';
        await route('replica_b');
        await deploy('a', current);
        await route('$canary_pool');
        phase = 'canary';
        await sleep(12000);
        const c = stats.get('canary');
        assert(c && c.total >= 100, 'Insufficient canary sample');
        const share = c.a / c.total;
        console.log('Canary share', (share * 100).toFixed(2) + '%');
        assert(share >= 0.04 && share <= 0.18 && c.errors / c.total <= 0.005, 'Canary failed');
        phase = 'update-b';
        await route('replica_a');
        await deploy('b', current);
        await route('backend');
        phase = 'final';
        await sleep(3000);
    } finally {
        running = false;
        await Promise.all(jobs);
        evidence.phases = [...stats.values()];
        const total = evidence.phases.reduce((n, x) => n + x.total, 0);
        const errors = evidence.phases.reduce((n, x) => n + x.errors, 0);
        evidence.summary = { total, errors, seconds: (performance.now() - start) / 1000,
            errorPercent: 100 * errors / total };
        console.table(evidence.phases);
        console.log(evidence.summary);
    }
    assert(evidence.summary.errorPercent <= 0.5, 'Technical error limit exceeded');
}

async function main() {
    const { Client } = createRequire(new URL('../backend/package.json', import.meta.url))('pg');
    const db = new Client({ host: '127.0.0.1', port: 5433, user: process.env.POSTGRES_USER,
        database: process.env.POSTGRES_DB, password: process.env.POSTGRES_PASSWORD });
    await db.connect();
    let enabled;
    try {
        const query = await db.query("SELECT variants_enabled FROM products WHERE title='Mouse Pad'");
        assert.equal(query.rowCount, 1);
        enabled = query.rows[0].variants_enabled;
    } finally { await db.end(); }
    await prepareOld();
    for (const id of ['a', 'b']) assert.equal((await get(direct[id] + '/ready')).status, 200);
    await mkdir('experiments/latest', { recursive: true });
    try {
        await compatibility();
        await drain();
        await variants('off');
        await rolling();
        evidence.passed = true;
    } finally {
        try {
            for (const id of ['a', 'b']) {
                const currentVersion = await get(direct[id] + catalog).catch(() => null);
                if (currentVersion?.version !== '6') {
                    await route(id === 'a' ? 'replica_b' : 'replica_a');
                    await deploy(id, current);
                }
            }
            await route('backend');
            await variants(enabled ? 'on' : 'off');
        } finally {
            await writeFile('experiments/latest/web-rollout.json', JSON.stringify(evidence, null, 2));
        }
    }
    console.log('PASS Web rollout');
}

await main();