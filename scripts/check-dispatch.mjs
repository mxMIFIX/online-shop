import { createServer } from 'node:http';
import { readFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = fileURLToPath(new URL('../frontend/dist/', import.meta.url));
const html = readFileSync(join(root, 'index.html'), 'utf8');
const browsers = [process.env.CHROME_PATH, '/usr/bin/chromium', '/usr/bin/google-chrome'];
for (const dir of [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]) {
    if (dir) browsers.push(join(dir,'Google/Chrome/Application/chrome.exe'), join(dir,'Microsoft/Edge/Application/msedge.exe'));
}
const browser = browsers.find(path => path && existsSync(path));
assert(browser, 'Set CHROME_PATH to Chrome or Edge');

function exercise() {
    const id = 'abcd1234-1111-4444-8000-000000000001';
    const order = {id, total_minor:'45000', created_at:'2026-12-26T08:00:00Z'};
    let sent = 0;
    let confirmed = false;
    let prompts = 0;
    window.confirm = () => { prompts++; return confirmed; };
    window.fetch = async (input, options = {}) => {
        const path = new URL(input, location.href).pathname;
        if (path === '/v1/auth/refresh') return Response.json({
            user: { id, role:'manager', email:'manager@example.test' },
            access_token:'mock.' + btoa(JSON.stringify({jti:id})) + '.mock',
            expires_at:new Date(Date.now()+600000).toISOString(),
        });
        if (path === '/v1/staff/products') return Response.json([]);
        if (path === '/v1/staff/dispatch') return Response.json(sent ? [] : [order]);
        if (path === '/v1/staff/orders/' + id + '/ship' && options.method === 'POST') {
            sent++;
            return Response.json({ id, status:'shipped', version:3 });
        }
        return Response.json({}, { status:404 });
    };
    const interval = setInterval(() => {
        const row = document.querySelector('.dispatch .stock-row');
        if (!sent && row && row.textContent.includes('ABCD1234') && row.textContent.includes('450')) {
            const button = row.querySelector('button');
            if (!button || button.disabled) return;
            button.click();
            if (sent || prompts !== 1) return;
            confirmed = true;
            button.click();
        }
        if (sent === 1 && prompts === 2 && !row &&
            document.querySelector('.dispatch [role=status]')?.textContent.includes('підтверджено')) {
            clearInterval(interval);
            document.body.dataset.dispatch = 'passed';
        }
    }, 80);
}
const page = html.replace('<head>', '<head><script>(' + exercise.toString() + ')()</script>');
const mime = { '.js':'text/javascript', '.css':'text/css', '.woff2':'font/woff2', '.png':'image/png' };
const server = createServer((req, res) => {
    if (req.url === '/') return res.writeHead(200, {'Content-Type':'text/html; charset=utf-8'}).end(page);
    if (!/^\/assets\/[a-zA-Z0-9_.-]+$/.test(req.url) || !existsSync(join(root, req.url))) return res.writeHead(404).end();
    res.writeHead(200, {'Content-Type':mime[extname(req.url)] || 'application/octet-stream'});
    res.end(readFileSync(join(root,req.url)));
});
const profile = mkdtempSync(join(tmpdir(), 'starstore-review-'));
await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
try {
    const child = spawn(browser, ['--headless=new', '--no-first-run', '--disable-background-networking',
        '--user-data-dir=' + profile, '--virtual-time-budget=7000', '--dump-dom',
        'http://127.0.0.1:' + server.address().port + '/'], {timeout:30000, stdio:['ignore','pipe','pipe']});
    let output = '';
    let errors = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { errors += chunk; });
    const code = await new Promise((resolve,reject) => {
        child.on('error',reject);
        child.on('close',resolve);
    });
    assert.equal(code,0,errors.slice(-500));
    assert(output.includes('data-dispatch="passed"'), 'Dispatch UI did not pass. Rebuild frontend and check the manager page.');
    console.log('PASS dispatch UI with simulated API: render, cancel, confirm, one POST, removal');
} finally {
    server.close();
    rmSync(profile, {recursive:true, force:true, maxRetries:5, retryDelay:300});
}
