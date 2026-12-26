import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';

const token = process.env.API_TOKEN;
const cores = Number(process.env.PHYSICAL_CORES);
const quick = process.argv.includes('--quick');
assert(token, 'API_TOKEN missing');
if (!quick) assert(Number.isInteger(cores) && cores > 0, 'Set PHYSICAL_CORES');
const base = {a: 0, b: 24, n: 100003, workers: 1, method: 'midpoint', order: 'forward'};
const counts = [1, 2, 4];

async function call(path, body, status = 200, auth = true) {
    const response = await fetch('http://127.0.0.1:8000/v1/' + path, {
        method: body ? 'POST' : 'GET',
        headers: {
            ...(auth ? {Authorization: 'Bearer ' + token} : {}),
            ...(body ? {'Content-Type': 'application/json'} : {}),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(100000),
    });
    const text = await response.text();
    assert.equal(response.status, status, text.slice(0, 350));
    return JSON.parse(text);
}

async function compute(options) {
    const job = {...base, ...options};
    const r = await call('compute', job);
    const F = t => 100 * (t - 6 / Math.PI * Math.cos(Math.PI * t / 12));
    const ref = F(job.b) - F(job.a);
    const bound = 50 * (Math.PI / 12) ** 2 * (job.b - job.a) ** 3 / (24 * job.n ** 2);
    const tolerance = bound + Math.max(1, Math.abs(ref)) * 1e-12;
    assert.equal(r.workers, job.workers);
    assert.equal(r.n, job.n);
    assert(r.elapsed_ms > 0 && Math.abs(ref - r.reference) < 1e-9);
    assert(Math.abs(Math.abs(r.value - ref) - r.error) < 1e-9);
    if (job.mode === 'unsafe') {
        assert(!r.accurate && r.error > tolerance);
    } else {
        assert(r.accurate && Math.abs(r.value - ref) <= tolerance);
    }
    return r;
}

await call('compute', base, 401, false);
for (const invalid of [{n: 0}, {workers: 3}, {b: 0}, {method: 'other'}, {order: null}]) {
    await call('compute', {...base, ...invalid}, 422);
}
const daily = [];
for (const workers of counts) daily.push(await compute({workers}));

async function checkHistogram() {
    const { Client } = createRequire(new URL('../backend/package.json', import.meta.url))('pg');
    const db = new Client({
        host: '127.0.0.1', port: 5433, database: process.env.POSTGRES_DB,
        user: process.env.POSTGRES_USER, password: process.env.POSTGRES_PASSWORD,
    });
    const user = randomUUID();
    const products = counts.map(() => randomUUID());
    const results = [];
    const baseline = await call('histogram?workers=1');
    await db.connect();
    try {
        await db.query('BEGIN');
        await db.query("INSERT INTO users(id,email,role) VALUES ($1,$2,'customer')", [user, user + '@example.test']);
        for (let size = 1; size <= products.length; size++) {
            const id = randomUUID();
            await db.query('INSERT INTO products(id,title,price_minor,on_sale) VALUES ($1,$2,100,false)',
                [products[size - 1], 'Histogram ' + id]);
            await db.query(`INSERT INTO shop_orders(id,user_id,total_minor,status,version,expires_at)
                VALUES ($1,$2,$3,'cancelled',1,now()+interval '15 minutes')`, [id, user, size * 100]);
            await db.query(`INSERT INTO order_lines(order_id,product_id,qty,unit_price_minor)
                SELECT $1,p,1,100 FROM unnest($2::uuid[]) AS ids(p)`, [id, products.slice(0, size)]);
        }
        await db.query('COMMIT');
        try {
            const expected = {...baseline.bins};
            for (const size of [1, 2, 3]) expected[size] = (expected[size] ?? 0) + 1;
            for (const workers of counts) {
                const h = await call('histogram?workers=' + workers);
                assert.equal(h.workers, workers);
                assert(h.matches);
                assert.deepEqual(h.bins, h.sequential);
                assert.deepEqual(h.bins, expected, 'Run without concurrent Web purchases');
                assert.equal(h.orders, baseline.orders + 3);
                assert.equal(Object.values(h.bins).reduce((a, b) => a + b, 0), h.orders);
                results.push({...h, baseline: baseline.bins});
            }
            return results;
        } finally {
            await db.query('BEGIN');
            await db.query('DELETE FROM shop_orders WHERE user_id=$1', [user]);
            await db.query('DELETE FROM users WHERE id=$1', [user]);
            await db.query('DELETE FROM products WHERE id=ANY($1::uuid[])', [products]);
            await db.query('COMMIT');
        }
    } finally {
        await db.end();
    }
}
const histogram = await checkHistogram();
await compute({a: 2, b: 15, n: 101, workers: 4, order: 'reverse'});
const coarse = await compute({b: 12, n: 64, workers: 4});
const fine = await compute({b: 12, n: 128, workers: 4});
const ratio = coarse.error / fine.error;
const richardson = fine.value + (fine.value - coarse.value) / 3;
const error = Math.abs(richardson - fine.reference);
assert(ratio > 3.99 && ratio < 4.01 && fine.error > 1000 * fine.rounding);
assert(error < fine.error);
const synchronization = [];
for (const mode of ['unsafe', 'locked', 'local']) {
    synchronization.push(await compute({mode, workers: 4}));
}
console.table(synchronization.map(({mode, value, error, accurate}) => ({mode, value, error, accurate})));
console.log({ratio, richardson, error, bins: histogram.at(-1).bins});

function stats(rows, baseline) {
    const times = rows.map(r => r.elapsed_ms).sort((a, b) => a - b);
    const median = times[1];
    const speedup = (baseline ?? median) / median;
    const {workers, start_method} = rows[0];
    return {
        workers, start_method, median, min: times[0], max: times[2],
        spread: times[2] - times[0], speedup, efficiency: speedup / workers
    };
}

async function measure(n, workers, start_method = 'spawn') {
    const runs = [];
    for (let i = 0; i < 3; i++) runs.push(await compute({n, workers, start_method}));
    return runs;
}

async function benchmark() {
    let n = 8000000;
    let single;
    for (; ;) {
        console.log('Calibrating n =', n);
        const probe = await compute({n});
        if (probe.elapsed_ms >= 1000) {
            single = await measure(n, 1);
            if (stats(single).min >= 1000) break;
        }
        assert(n < 64000000, 'T1 < 1 s at maximum n');
        n *= 2;
    }
    const runs = [single, await measure(n, 2), await measure(n, 4)];
    const profile = await compute({n, workers: 4, profile: true});
    assert(profile.profile.startup_ms > 0);
    const hypothesis = 'Запуск процесів через fork зменшить час порівняно зі spawn за однакових n і p=4.';
    console.log(profile.profile, hypothesis);
    runs.push(await measure(n, 4, 'fork'));
    const baseline = stats(single).median;
    const summary = runs.map(row => stats(row, baseline));
    console.table(summary);
    const diff = summary[2].median - summary[3].median;
    const overlap = summary[2].min <= summary[3].max && summary[3].min <= summary[2].max;
    const startupPercent = 100 * profile.profile.startup_ms / profile.elapsed_ms;
    const finding = 'Частка запуску ' + startupPercent.toFixed(2) + '%. ' +
        'Різниця медіан spawn − fork ' + diff.toFixed(2) + ' мс. ' +
        (overlap ? 'Діапазони перекриваються, стійкої переваги не встановлено.' :
            diff > 0 ? 'Результат узгоджується з меншими витратами запуску fork.' :
                'Гіпотеза не підтвердилась. Витрати запуску не пояснюють загальний час.');
    console.log(finding);
    return {physical_cores: cores, n, runs, summary, profile, hypothesis, finding};
}

const timing = quick ? null : await benchmark();
const report = {
    date: new Date(), daily, histogram, synchronization,
    accuracy: {coarse, fine, ratio, richardson, error}, timing, quick, passed: true
};
const file = 'experiments/latest/dpc-lab2' + (quick ? '-quick' : '') + '.json';
await mkdir('experiments/latest', {recursive: true});
await writeFile(file, JSON.stringify(report, null, 2) + '\n');
console.log('PASS', file);
