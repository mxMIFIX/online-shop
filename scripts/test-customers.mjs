import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { hashPassword } from '../backend/src/auth/password.ts';

export async function loginCustomers(db, ids) {
    const password = randomUUID();
    const result = await db.query(`
        UPDATE users SET password_hash=$1
        WHERE id=ANY($2::uuid[]) AND password_hash IS NULL
        AND role='customer' AND email=id::text || '@example.test'
        RETURNING id,email
    `, [await hashPassword(password), ids]);
    assert.equal(result.rowCount, ids.length, 'Expected new test customers');
    const tokens = new Map();
    const pending = result.rows;
    async function login() {
        while (pending.length) {
            const { id, email } = pending.pop();
            const response = await fetch('http://127.0.0.1:' + (process.env.NGINX_PORT || 3000) + '/v1/auth/login', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email, password }), signal: AbortSignal.timeout(30000),
            });
            assert.equal(response.status, 200, 'Test login failed');
            const data = await response.json();
            assert.equal(data.user.id, id);
            assert(data.access_token);
            tokens.set(id, 'Bearer ' + data.access_token);
            if (tokens.size % 100 === 0) console.log('Authenticated', tokens.size, 'of', ids.length);
        }
    }
    const results = await Promise.allSettled(Array.from({ length: Math.min(ids.length, 4) }, login));
    const failed = results.find(r => r.status === 'rejected');
    if (failed) throw failed.reason;
    return tokens;
}
