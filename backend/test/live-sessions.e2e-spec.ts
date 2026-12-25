import './helpers/login';
import * as request from 'supertest';
import { createHash } from 'node:crypto';
import { DataSource } from 'typeorm';

const origin = 'http://localhost:5173';
const a = request('http://127.0.0.1:8001');
const b = request('http://127.0.0.1:8002');
const db = new DataSource({
    type: 'postgres', host: '127.0.0.1', port: 5433,
    database: process.env.POSTGRES_DB, username: process.env.POSTGRES_USER,
    password: process.env.POSTGRES_PASSWORD, synchronize: false,
});

describe('Live sessions', () => {
    let auth = '';
    let cookie = '';
    let id = '';

    beforeAll(async () => {
        await db.initialize();
        const response = await a.post('/v1/auth/login').set('Origin', origin)
            .send({ email: 'buyer1@example.com', password: process.env.BUYER1_PASSWORD }).expect(200);
        auth = 'Bearer ' + response.body.access_token;
        id = response.body.user.id;
        const value = response.headers['set-cookie'][0];
        expect(value).toMatch(/HttpOnly/i);
        expect(value).toMatch(/SameSite=Strict/i);
        expect(value).toContain('Path=/v1/auth');
        cookie = value.split(';')[0];
    }, 15000);

    afterAll(async () => {
        try {
            if (auth) await a.post('/v1/auth/logout').set('Authorization', auth);
        } finally {
            if (db.isInitialized) await db.destroy();
        }
    });

    it('restores the same account on the second replica', async () => {
        const result = await b.post('/v1/auth/refresh').set('Cookie', cookie)
            .set('Origin', origin).expect('Access-Control-Allow-Credentials', 'true').expect(200);
        expect(result.body.user.id).toBe(id);
        await a.get('/v1/me').set('Authorization', 'Bearer ' + result.body.access_token).expect(200);
    });

    it('rejects missing credentials and untrusted origins', async () => {
        await b.post('/v1/auth/refresh').set('Origin', origin).expect(401);
        await b.post('/v1/auth/refresh').set('Cookie', cookie).expect(403);
        await b.post('/v1/auth/refresh').set('Cookie', cookie).set('Origin', 'http://localhost:5174').expect(403);
        await a.post('/v1/ws-tickets').expect(401);
        await a.get('/v1/me/notifications').expect(401);
    });

    it('stores only the ticket digest and limits its lifetime to 30 seconds', async () => {
        const response = await a.post('/v1/ws-tickets').set('Authorization', auth).expect(201);
        expect(response.body.ticket).toMatch(/^[0-9a-f]{64}$/);
        const digest = createHash('sha256').update(response.body.ticket).digest('hex');
        const [row] = await db.query(`
            SELECT s.user_id, extract(epoch FROM t.expires_at - now()) AS remaining
            FROM ws_tickets t JOIN web_sessions s ON s.id = t.session_id WHERE ticket_hash = $1
        `, [digest]);
        expect(row.user_id).toBe(id);
        expect(Number(row.remaining)).toBeGreaterThan(0);
        expect(Number(row.remaining)).toBeLessThanOrEqual(30);
    });

    it('reads an ordered private feed bounded by the captured head', async () => {
        const path = '/v1/me/notifications';
        const { body } = await a.get(path + '/head').set('Authorization', auth).expect(200);
        expect(Number.isSafeInteger(body.head)).toBe(true);
        const page = await b.get(path + '?after=0&through=' + body.head).set('Authorization', auth).expect(200);
        const expected = await db.query(
            'SELECT id FROM notifications WHERE user_id=$1 AND position <= $2 ORDER BY position LIMIT 51',
            [id, body.head],
        );
        expect(page.body.items.map((n: { id: string }) => n.id)).toEqual(expected.slice(0, 50).map(n => n.id));
        expect(page.body.has_more).toBe(expected.length > 50);
        for (const query of ['after=-1', 'after=2&through=1', 'after=1.5', 'after=1&after=2']) {
            await a.get(path + '?' + query).set('Authorization', auth).expect(422);
        }
    });

    it('revokes the cookie, bearer and unused ticket together', async () => {
        const { body } = await b.post('/v1/ws-tickets').set('Authorization', auth).expect(201);
        const digest = createHash('sha256').update(body.ticket).digest('hex');
        const result = await b.post('/v1/auth/logout').set('Authorization', auth).set('Cookie', cookie).expect(204);
        expect(result.headers['set-cookie'][0]).toContain('star_refresh=;');
        await a.post('/v1/auth/refresh').set('Origin', origin).set('Cookie', cookie).expect(401);
        await a.get('/v1/me').set('Authorization', auth).expect(401);
        expect(await db.query('SELECT 1 FROM ws_tickets WHERE ticket_hash=$1', [digest])).toEqual([]);
    });
});
