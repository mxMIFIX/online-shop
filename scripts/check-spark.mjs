import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

const api = 'http://127.0.0.1:8000/v1/reports/main';
const root = 'experiments/latest/spark';
const token = process.env.API_TOKEN;
assert(token, 'Missing API_TOKEN');
const auth = { Authorization: 'Bearer ' + token };
async function request(path, expected = 200, body, authenticated = true) {
    const response = await fetch(api + path, {
        headers: { ...(authenticated ? auth : {}), 'Content-Type': 'application/json' },
        method: body ? 'POST' : 'GET', body: JSON.stringify(body),
        signal: AbortSignal.timeout(40000),
    });
    const value = await response.json();
    assert.equal(response.status, expected, path + ' ' + response.status + ' ' + (value.detail ?? ''));
    return value;
}

function index(rows) {
    const values = new Map();
    for (const { category, week, orders, units, revenue_minor } of rows) {
        const key = category + ':' + week;
        assert(!values.has(key));
        assert([orders, units, revenue_minor].every(Number.isSafeInteger));
        values.set(key, { orders, units, revenue_minor });
    }
    return values;
}

async function save(name, value) {
    await writeFile(root + '/' + name + '.json', JSON.stringify(value, null, 2));
}

async function run(dataset, mode, reference) {
    const previous = (await request('')).report;
    const { run_id } = await request('/refresh', 202, { dataset, mode });
    const name = dataset + '-' + mode;
    console.log(name, run_id);
    await request('/refresh', 409, { dataset, mode });
    let killed = false;
    const end = Date.now() + 450000;
    while (Date.now() < end) {
        await sleep(2000);
        const status = await request('');
        assert.equal(status.run_id, run_id);
        if (status.state === 'failed') throw new Error(status.error);
        if (status.state === 'running') {
            if (status.report?.run_id !== run_id) assert.deepEqual(status.report, previous);
            if (mode === 'recovery' && status.executor && !killed) {
                const { worker, app } = status.executor;
                assert(['spark-worker-1', 'spark-worker-2'].includes(worker));
                assert(/^app-[0-9-]+$/.test(app));
                execFileSync('docker', ['compose', 'exec', '-T', worker, 'python', 'stop_executor.py', app],
                    { timeout: 15000, stdio: 'inherit' });
                killed = true;
            }
            continue;
        }
        assert.equal(status.state, 'succeeded');
        const report = status.report;
        assert.equal(report.run_id, run_id);
        assert.equal(report.mode, mode);
        assert.deepEqual(report.data, reference.data);
        assert.deepEqual(index(report.rows), index(reference.rows));
        assert.equal(report.rows.reduce((n, row) => n + row.orders, 0), reference.data.rows);
        assert.equal(report.matches, true);
        assert.match(report.plan, mode === 'broadcast' ? /BroadcastHashJoin/ : /SortMergeJoin/);
        assert.match(report.plan, /Exchange/);
        assert.match(report.plan, /partial_sum/);
        if (mode === 'recovery') {
            assert(killed && report.metrics.lost.length && report.metrics.retries.length);
        }
        await save(name, report);
        await writeFile(root + '/' + name + '.txt', report.plan);
        const stages = report.metrics.stages.filter(s => s.total_read_rows > 0);
        const stage = stages.sort((a, b) => b.total_read_rows - a.total_read_rows)[0];
        assert(stage);
        return {
            name, elapsed_ms: report.elapsed_ms, groups: report.rows.length,
            stage: stage.stage, max_read: stage.max_read_rows, median_read: stage.median_read_rows,
            max_ms: stage.max_ms, median_ms: stage.median_ms, lost: report.metrics.lost.length,
            matches: report.matches,
        };
    }
    throw new Error('Timeout ' + name);
}

await mkdir(root, { recursive: true });
await request('', 401, undefined, false);
await request('/refresh', 422, { mode: 'unknown' });
const prediction = 'При shuffle join хіт концентрує дані в одній частині. Сіль має зменшити найбільший обсяг читання. Broadcast має усунути пересилання історії для з’єднання.';
await writeFile(root + '/prediction.txt', prediction);
console.log(prediction);
const summary = [];
for (const dataset of ['small', 'large']) {
    const reference = await request('/reference?dataset=' + dataset);
    assert.equal(reference.data.hot_share, 0.5);
    assert.equal(reference.data.rows, dataset === 'large' ? 200000 : 240);
    assert.equal(reference.rows.length, 40);
    console.log(reference.data);
    await save(dataset + '-reference', reference);
    for (const mode of dataset === 'small' ? ['shuffle'] : ['shuffle', 'salt', 'broadcast', 'recovery']) {
        summary.push(await run(dataset, mode, reference));
        await save('summary', summary);
    }
}
console.table(summary);
console.log('PASS DPC Spark');
