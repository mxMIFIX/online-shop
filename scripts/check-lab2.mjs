import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import {
    registerHooks,
    stripTypeScriptTypes,
} from 'node:module';
import { fileURLToPath } from 'node:url';

process.chdir(
    fileURLToPath(new URL('../', import.meta.url)),
);

async function testRetries() {
    const client = new URL(
        '../frontend/src/api/client.ts',
        import.meta.url,
    ).href;

    const hook = registerHooks({
        load(url, context, next) {
            if (url !== client) {
                return next(url, context);
            }

            const source = stripTypeScriptTypes(
                readFileSync(new URL(url), 'utf8'),
            );

            return {
                format: 'module',
                source: 'import.meta.env = {};\n' + source,
                shortCircuit: true,
            };
        },
    });

    const {
        createOrder,
        UnknownOrderResultError,
    } = await import('../frontend/src/api/orders.ts');

    const { acceptSession } = await import('../frontend/src/api/client.ts');
    hook.deregister();

    const store = new Map();

    const original = Object.getOwnPropertyDescriptor(
        globalThis,
        'sessionStorage',
    );

    const fetch = globalThis.fetch;

    Object.defineProperty(globalThis, 'sessionStorage', {
        configurable: true,
        value: {
            getItem: key => store.get(key) ?? null,
            setItem: (key, value) => store.set(key, value),
            removeItem: key => store.delete(key),
        },
    });

    const body = {
        items: [
            {
                product_id: crypto.randomUUID(),
                qty: 1,
            },
        ],
    };

    const user = crypto.randomUUID();
    const payload = Buffer.from(JSON.stringify({ jti: crypto.randomUUID() })).toString('base64url');
    acceptSession({
        access_token: 'test.' + payload + '.test', user: { id: user },
        expires_at: new Date(Date.now() + 600000).toISOString(),
    });
    const calls = [];

    const success = () => Response.json(
        { id: 'saved' },
        { status: 201 },
    );

    let respond;

    globalThis.fetch = async (_, options) => {
        calls.push({
            key: new Headers(options.headers).get('Idempotency-Key'),
            body: options.body,
            at: performance.now(),
        });

        return respond();
    };

    try {
        respond = () => calls.length === 1
            ? new Response('', {
                status: 503,
                headers: {
                    'Retry-After': '1',
                },
            })
            : success();

        assert.equal(
            (await createOrder(user, body)).id,
            'saved',
        );

        assert.equal(calls.length, 2);
        assert(calls[1].at - calls[0].at >= 995);
        assert.equal(calls[0].key, calls[1].key);
        assert.equal(store.size, 0);

        calls.length = 0;

        respond = () => {
            throw new TypeError('Offline');
        };

        await assert.rejects(
            createOrder(user, body),
            UnknownOrderResultError,
        );

        assert.equal(calls.length, 4);
        assert.equal(store.size, 1);

        respond = success;

        await createOrder(user, body);

        assert.equal(calls.length, 5);

        assert(
            calls[0].key &&
            calls.every(call =>
                call.key === calls[0].key &&
                call.body === JSON.stringify(body),
            ),
        );

        assert.equal(store.size, 0);

        calls.length = 0;

        respond = () => new Response('', {
            status: 429,
            headers: {
                'Retry-After': '60',
            },
        });

        await assert.rejects(
            createOrder(user, body),
            UnknownOrderResultError,
        );

        assert.equal(calls.length, 1);

        console.log(
            'PASS client retries, Retry-After, unknown result, same key after recovery',
        );
    } finally {
        globalThis.fetch = fetch;

        if (original) {
            Object.defineProperty(
                globalThis,
                'sessionStorage',
                original,
            );
        } else {
            delete globalThis.sessionStorage;
        }
    }
}

function run(command, args, env = {}) {
    execFileSync(command, args, {
        stdio: 'inherit',
        env: {
            ...process.env,
            ...env,
        },
    });
}

function compose(faults, ...args) {
    run('docker', ['compose', ...args], {
        FAULTS: faults,
    });
}

function checkAll() {
    assert(
        existsSync('.env'),
        'Missing .env',
    );

    assert(
        !existsSync('faults/after_commit_before_response'),
        'Remove the pending fault before testing',
    );

    const schema = readFileSync(
        'dpc/openapi.yaml',
        'utf8',
    );

    for (const path of [
        '/v1/compute:',
        '/v1/histogram:',
    ]) {
        assert(schema.includes(path), path);
    }

    const cores = process.platform === 'win32'
        ? execFileSync(
            'powershell.exe',
            [
                '-NoProfile',
                '-Command',
                '(Get-CimInstance Win32_Processor | Measure-Object NumberOfCores -Sum).Sum',
            ],
            { encoding: 'utf8' },
        ).trim()
        : process.env.PHYSICAL_CORES;

    assert(
        Number.isInteger(Number(cores)) &&
        Number(cores) > 0,
        'Set PHYSICAL_CORES',
    );

    compose('off', 'config', '--quiet');

    try {
        compose(
            'on',
            'up',
            '-d',
            '--build',
            '--wait', 'app-a', 'app-b',
        );

        compose('on', 'restart', 'nginx');

        if (process.platform === 'win32') {
            run(
                'cmd.exe',
                ['/d', '/c', 'npm run check:web2'],
                { FAULTS: 'on' },
            );
        } else {
            run(
                'npm',
                ['run', 'check:web2'],
                { FAULTS: 'on' },
            );
        }
    } finally {
        compose('off', 'up', '-d', '--wait', 'app-a', 'app-b');
        compose('off', 'restart', 'nginx');
    }

    run(
        process.execPath,
        [
            '--env-file=.env',
            'scripts/test-order-changes.mjs',
        ],
        { FAULTS: 'off' },
    );

    run(
        process.execPath,
        [
            '--env-file=.env',
            'scripts/dpc-lab2.mjs',
        ],
        { PHYSICAL_CORES: cores },
    );

    console.log('PASS Lab 2');
}

await testRetries();

if (!process.argv.includes('--client-only')) {
    checkAll();
}