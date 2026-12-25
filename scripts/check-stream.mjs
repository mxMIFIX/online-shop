import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';

const origin = 'http://127.0.0.1:8000/v1/panel';
const stamp = randomUUID().slice(0, 12);
const token = process.env.API_TOKEN;
const zero = Date.parse('2026-01-12T00:00:00Z');
const session = randomUUID();
const products = new Map();
const marker = '__clock__';

function add(minute, category, qty = 1) {
    if (!products.has(category)) products.set(category, randomUUID());
    return {
        event_id: randomUUID(), session_id: session, product_id: products.get(category),
        category, qty, event_time: new Date(zero + minute * 60000).toISOString(),
    };
}

const basic = [
    add(1, 'audio', 5), add(2, 'input', 2), add(5, 'audio', 3),
    add(9, 'input'), add(10, 'audio'), add(14, 'audio', 2),
    add(40, marker), add(41, marker),
];
const duplicates = [basic[0], basic[0], ...basic.slice(1, 5), basic[4], ...basic.slice(5)];
const late = [
    add(1, 'audio', 5), add(14, 'input'), add(14, marker), add(6, 'offline'),
    add(11, 'near'), add(24, 'input'), add(50, marker), add(51, marker),
];

function reference(events, width) {
    const groups = new Map();
    const seen = new Set();
    for (const item of events) {
        if (seen.has(item.event_id) || item.category === marker) continue;
        seen.add(item.event_id);
        const step = width * 60;
        const start = Math.floor(Date.parse(item.event_time) / 1000 / step) * step;
        const key = item.category + ':' + start;
        const row = groups.get(key) ?? { category: item.category, start, end: start + step, additions: 0 };
        row.additions++;
        groups.set(key, row);
    }
    return [...groups.values()].sort((a, b) => a.start - b.start || a.category.localeCompare(b.category));
}

function compose(args, input) {
    const result = spawnSync('docker', ['compose', ...args], {
        encoding: 'utf8', input, timeout: 360000, maxBuffer: 16 * 1024 * 1024,
    });
    if (result.error) throw result.error;
    return result;
}

function ensure(result) {
    if (result.status !== 0) throw new Error((result.stderr + result.stdout).slice(-5000));
    return result.stdout.trim();
}

async function get(path, status = 200, authorized = true) {
    const response = await fetch(origin + path, {
        headers: authorized ? { Authorization: 'Bearer ' + token } : {},
        signal: AbortSignal.timeout(10000),
    });
    const content = await response.json();
    assert.equal(response.status, status, JSON.stringify(content));
    return content;
}

const evidence = { stamp, input: {}, runs: [] };
function publish(name, events) {
    const key = stamp + '-' + name;
    const raw = ensure(compose(['exec', '-T', 'stream', 'python', '-B', 'publish.py'],
        JSON.stringify({ key, events })));
    const range = { key, ...JSON.parse(raw) };
    evidence.input[name] = { range, events };
    return range;
}

async function run(name, source, width = 10, delay = 2, fault = false) {
    const run = stamp + '-' + name;
    const { range, events } = evidence.input[source];
    const config = { run, ...range, width, delay, fault };
    const command = ['run', '--rm', '--no-deps', '-T', 'stream', 'python', '-Bu', 'stream.py', JSON.stringify(config)];
    console.log('Running', name, 'window', width, 'delay', delay);
    let crash = null;
    if (fault) {
        const attempt = compose(command);
        if (attempt.status === 0 || !attempt.stdout.includes('FAULT_AFTER_COMMIT')) {
            throw new Error((attempt.stderr + attempt.stdout).slice(-4000));
        }
        crash = Number(attempt.stdout.match(/FAULT_AFTER_COMMIT (\d+)/)[1]);
        console.log('Restarting from checkpoint', run, 'batch', crash);
    }
    const output = ensure(compose(command));
    if (fault) assert(output.includes('REPLAY_CONFIRMED'));
    const progress = JSON.parse(output.split(/\r?\n/).find(line => line.startsWith('PROGRESS ')).slice(9));
    const panel = await get('?run=' + run);
    const batch = await get('/batch?run=' + run);
    assert.equal(panel.run, run);
    assert.equal(panel.window_minutes, width);
    assert.equal(panel.delay_minutes, delay);
    assert.deepEqual(batch.rows, reference(events, width));
    const accepted = events.filter(e => e.category !== marker && !(name === 'short' && e.category === 'offline'));
    assert.deepEqual(panel.rows, reference(accepted, width));
    if (name !== 'short') assert.deepEqual(panel.rows, batch.rows);
    const item = { name, panel, batch, progress, crash, replay: fault };
    if (source === 'late') {
        const kept = new Set(panel.rows.map(row => row.category + ':' + row.start));
        const records = events.filter(e => e.category !== marker);
        const included = records.filter(e => kept.has(e.category + ':' + Math.floor(Date.parse(e.event_time) / 600000) * 600));
        const excluded = records.filter(e => !included.includes(e));
        item.included = included.map(e => e.event_id);
        item.excluded = excluded.map(e => e.event_id);
        item.dropped_share = excluded.length / records.length;
        assert.equal(progress.reduce((sum, p) => sum + p.dropped, 0), excluded.length);
        console.table(records.map(e => ({ category: e.category, minute: e.event_time.slice(11, 16),
            accepted: included.includes(e) })));
    }
    evidence.runs.push(item);
    console.log('PASS', name, 'windows', panel.rows.length, 'first result ms', panel.first_final_ms);
    return panel.rows;
}

if (process.argv.includes('--self-test')) {
    assert.deepEqual(reference(basic, 10), reference(duplicates, 10));
    assert.equal(reference(basic, 10).length, 3);
    assert.equal(reference(basic, 5).length, 5);
    assert.equal(reference(basic, 10)[0].additions, 2);
    assert.equal(reference(late, 10).length, 5);
    console.log('PASS reference and fixtures');
} else {
    assert(token, 'Set API_TOKEN in .env');
    await get('', 401, false);
    await get('/batch', 401, false);
    await get('?run=invalid!', 422);
    await get('');
    await get('/batch');
    console.log('Prediction: 2 min drops offline, 12 min keeps it. Both keep near.');
    console.log('The shorter delay should finalize the first window at an earlier input offset.');
    publish('basic', basic);
    publish('duplicates', duplicates);
    publish('late', late);
    const base = await run('base', 'basic');
    const repeated = await run('duplicates', 'duplicates');
    assert.deepEqual(base, repeated);
    await run('five', 'basic', 5);
    await run('short', 'late');
    await run('long', 'late', 10, 12);
    const recovered = await run('recovery', 'basic', 10, 2, true);
    assert.deepEqual(base, recovered);
    await mkdir('experiments/latest', { recursive: true });
    await writeFile('experiments/latest/dpc-stream.json', JSON.stringify(evidence, null, 2));
    console.table(evidence.runs.map(({ name, panel, dropped_share }) => ({
        name, windows: panel.rows.length, additions: panel.rows.reduce((n, row) => n + row.additions, 0),
        firstBatch: panel.first_final_batch, firstFinalMs: panel.first_final_ms, droppedShare: dropped_share ?? 0,
    })));
    console.log('PASS DPC stream');
}
