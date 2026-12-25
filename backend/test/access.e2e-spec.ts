import * as request from 'supertest';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { verify } from 'jsonwebtoken';
import { login, logout } from './helpers/login';
import { api, expectProblemDetails, UNKNOWN_ID } from './helpers/api';

const a = request('http://127.0.0.1:8001');
const b = request('http://127.0.0.1:8002');
const db = new DataSource({
    type: 'postgres', host: '127.0.0.1', port: 5433,
    database: process.env.POSTGRES_DB, username: process.env.POSTGRES_USER,
    password: process.env.POSTGRES_PASSWORD, synchronize: false,
});
const email = randomUUID() + '@example.com';
const unknown = randomUUID() + '@example.com';
const password = randomUUID();
const product = randomUUID();
const staff = '/v1/products/' + product + '/close';
const allowed = 'http://localhost:5173';
const foreign = 'https://other.example';

describe('Web access', () => {
    let customer: string;
    let manager: string;
    let id: string;

    beforeAll(async () => {
        await db.initialize();
        manager = await login('manager');
        customer = await login('buyer2');
        await db.query("INSERT INTO products(id,title,price_minor) VALUES ($1,'Access test',2500)", [product]);
        await db.query('INSERT INTO stock(product_id,qty) VALUES ($1,5)', [product]);
    }, 15000);

    afterAll(async () => {
        if (!db.isInitialized) return;
        try {
            await db.transaction(async tx => {
                if (id) {
                    await tx.query('DELETE FROM shop_orders WHERE user_id=$1', [id]);
                    await tx.query('DELETE FROM users WHERE id=$1 AND email=$2', [id, email]);
                }
                await tx.query('DELETE FROM login_limits WHERE email IN ($1,$2)', [email, unknown]);
                await tx.query('DELETE FROM stock WHERE product_id=$1', [product]);
                await tx.query('DELETE FROM products WHERE id=$1', [product]);
            });
            await Promise.all([logout(customer), logout(manager)]);
        } finally {
            await db.destroy();
        }
    }, 15000);

    it('rejects role assignment during registration', async () => {
        await api.post('/v1/auth/register').send({ email, password, role: 'manager' }).expect(422);
    });

    it('shares identity, verifies ownership and revokes a still signed token', async () => {
        const user = await a.post('/v1/auth/register').send({ email, password }).expect(201);
        id = user.body.id;
        expect(user.body).toEqual({ id, email, role: 'customer' });
        const result = await a.post('/v1/auth/login').send({ email, password }).expect(200);
        const token = result.body.access_token;
        const bearer = 'Bearer ' + token;
        const me = await b.get('/v1/me').set('Authorization', bearer).expect(200);
        expect(me.body).toEqual(user.body);
        const created = await a.post('/v1/orders')
            .set('Authorization', bearer)
            .set('Idempotency-Key', randomUUID())
            .send({ items: [{ product_id: product, qty: 1 }] }).expect(201);
        const path = '/v1/orders/' + created.body.id;
        const tag = created.headers.etag;
        await b.get(path).set('Authorization', bearer).expect(200);
        const other = await b.get(path).set('Authorization', customer);
        const missing = await b.get('/v1/orders/' + UNKNOWN_ID).set('Authorization', customer);
        expectProblemDetails(other, 404);
        expectProblemDetails(missing, 404);
        expect(other.body.detail).toBe(missing.body.detail);
        await b.patch(path).set('Authorization', customer).set('If-Match', tag)
            .send({ delivery_address: 'Київ' }).expect(404);
        await b.post(path + '/cancel').set('Authorization', customer).expect(404);
        for (const field of ['user_id', 'status', 'version']) {
            await b.patch(path).set('Authorization', bearer).set('If-Match', tag)
                .send({ delivery_address: 'Київ', [field]: 'x' }).expect(422);
        }
        await b.post(path + '/cancel').set('Authorization', bearer).expect(200);
        await b.post('/v1/auth/logout').set('Authorization', bearer).expect(204);
        const claims = verify(token, process.env.JWT_SECRET!, {
            issuer: 'starstore', audience: 'starstore-web', algorithms: ['HS256'],
        });
        expect(claims).toHaveProperty('sub', id);
        await a.get('/v1/me').set('Authorization', bearer).expect(401);
        await b.get('/v1/me').set('Authorization', bearer).expect(401);
    }, 20000);

    it('limits attempts across both instances', async () => {
        for (let i = 0; i < 5; i++) {
            await (i % 2 ? b : a).post('/v1/auth/login')
                .send({ email: unknown, password }).expect(401);
        }
        const blocked = await b.post('/v1/auth/login').send({ email: unknown, password }).expect(429);
        expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    }, 20000);

    it('checks CORS and blocks a foreign origin before updating the product', async () => {
        await api.options(staff).set('Origin', allowed)
            .set('Access-Control-Request-Method', 'POST')
            .set('Access-Control-Request-Headers', 'authorization, content-type')
            .expect('Access-Control-Allow-Origin', allowed).expect(204);
        const rejected = await api.options(staff).set('Origin', foreign)
            .set('Access-Control-Request-Method', 'POST').expect(403);
        expect(rejected.headers['access-control-allow-origin']).toBeUndefined();
        await api.post(staff).set('Origin', foreign).set('Authorization', manager)
           .expect(403);
        await api.post(staff).set('Authorization', customer).expect(403);
        const list = await api.get('/v1/staff/products').set('Authorization', manager).expect(200);
        expect(list.body).toContainEqual({ id: product, title: 'Access test', on_sale: true });
        await api.post(staff).set('Origin', allowed).set('Authorization', manager)
           .expect(200);
        const catalog = await api.get('/v1/products?limit=50').expect(200);
        expect(catalog.body.items.some(item => item.id === product)).toBe(false);
        await api.post('/v1/products/' + product + '/reopen').set('Authorization', manager).expect(200);
    });
});
