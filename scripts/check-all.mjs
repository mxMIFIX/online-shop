import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const plan = process.argv.includes('--plan');
const win = process.platform === 'win32';
const env = process.env;
function run(bin, args, extra = {}) {
    console.log('>', bin === process.execPath ? 'node' : bin, ...args);
    if (!plan) execFileSync(bin, args, { stdio: 'inherit', env: { ...env, ...extra } });
}
const compose = (args, extra) => run('docker', ['compose', ...args.split(' ')], extra);
const npm = task => win ? run('cmd.exe', ['/d', '/c', 'npm run ' + task]) : run('npm', ['run', task]);
function script(name, ...args) {
    const file = 'scripts/' + name;
    assert(existsSync(file), 'Missing ' + file);
    run(process.execPath, ['--env-file=.env', file, ...args]);
}
async function ready() {
    if (plan) return;
    for (const port of [8001, 8002, env.NGINX_PORT || 3000]) {
        const deadline = Date.now() + 60000;
        for (;;) {
            const response = await fetch('http://127.0.0.1:' + port + '/ready', {
                signal: AbortSignal.timeout(3000),
            }).catch(() => null);
            if (response?.ok && (await response.json()).ready === true) break;
            assert(Date.now() < deadline, 'Readiness failed on port ' + port);
            await sleep(1000);
        }
    }
}
if (!plan) {
    for (const key of ['API_TOKEN', 'POSTGRES_DB', 'POSTGRES_USER', 'POSTGRES_PASSWORD', 'RAY_SECRET']) {
        assert(env[key], 'Missing ' + key);
    }
    if (!win) assert(Number.isInteger(Number(env.PHYSICAL_CORES)) && Number(env.PHYSICAL_CORES) > 0, 'Set PHYSICAL_CORES');
    assert((env.FAULTS || 'off') === 'off' && (env.RAY_FAULTS || 'off') === 'off', 'Disable faults first');
    assert((env.DPC_MODE || 'ray') === 'ray', 'Set DPC_MODE=ray');
    if (existsSync('faults')) assert(!readdirSync('faults').some(f => !f.startsWith('.')), 'Check existing fault markers');
    const has = (bin, ...args) => spawnSync(bin, args, { stdio: 'ignore' }).status === 0;
    assert(has('docker', 'info'), 'Start Docker Desktop');
    assert(has('docker', 'image', 'inspect', 'starstore-backend:lab5') ||
        has('git', 'rev-parse', '--verify', 'refs/tags/lab5^{commit}'), 'Missing lab5 tag or image');
}
compose('config --quiet');
npm('api:generate');
npm('check:code');
compose('up -d --build');
compose('up -d --no-deps --wait --wait-timeout 180 app-a app-b api gateway-a gateway-b external-sim spark-master spark-runner stream');
compose('restart nginx');
await ready();
const restart = 'up -d --no-deps --force-recreate --wait --wait-timeout 180 api';
try {
    compose(restart, { DPC_MODE: 'local', WORKERS: '3', QUEUE_CAPACITY: '20', RECEIVER_DELAY_MS: '0' });
    npm('check:tests');
    npm('check:experiments');
} finally {
    compose(restart);
}
script('check-lab2.mjs');
await ready();
script('check-ray.js');
npm('check:web4');
script('check-spark.mjs');
script('check-stream.mjs', '--all');
script('variants.mjs', 'prepare');
script('check-rollout.mjs');
await ready();
script('check-coordination.mjs');
console.log(plan ? 'Plan only' : 'PASS StarStore Web + DPC 1-6');
