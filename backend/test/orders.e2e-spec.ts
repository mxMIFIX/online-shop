import { login, logout } from './helpers/login';
import { randomUUID } from 'node:crypto';
import {
    api,
    PRODUCT_ID,
    UNKNOWN_ID,
    expectProblemDetails,
} from './helpers/api';

import type {
    OrderListDto,
} from '../../shared/dto';

describe('Orders API', () => {
    let customer: string;
    let manager: string;

    beforeAll(async () => {
        customer = await login('buyer1');
        manager = await login('manager');
    }, 15000);

    afterAll(async () => {
        await Promise.all([logout(customer), logout(manager)]);
    });


    it('GET /v1/orders returns customer orders', async () => {
        const response = await api
            .get('/v1/orders')
            .set('Authorization', customer)
            .expect(200);

        const data: OrderListDto = response.body;

        expect(Array.isArray(data.items)).toBe(true);
        expect(data).toHaveProperty('next_cursor');
    });

    it('requires an access token', async () => {
        expectProblemDetails(await api.get('/v1/orders'), 401);
    });

    it('rejects the obsolete identity header even with a valid JWT', async () => {
        const response = await api.get('/v1/orders')
            .set('Authorization', customer)
            .set('X-User-Id', UNKNOWN_ID);
        expectProblemDetails(response, 401);
    });

    it('rejects an invalid token', async () => {
        expectProblemDetails(await api.get('/v1/orders').set('Authorization', 'Bearer invalid'), 401);
    });

    it('rejects order creation by a manager', async () => {
        const response = await api
            .post('/v1/orders').set('Idempotency-Key', randomUUID())
            .set('Authorization', manager)
            .send({
                items: [
                    {
                        product_id: PRODUCT_ID,
                        qty: 1,
                    },
                ],
            });

        expectProblemDetails(response, 403);
    });

    it('rejects an empty order', async () => {
        const response = await api
            .post('/v1/orders').set('Idempotency-Key', randomUUID())
            .set('Authorization', customer)
            .send({ items: [] });

        expectProblemDetails(response, 422);
    });

    it.each([0, -1, 101, 1.5, '2'])(
        'rejects invalid quantity %s',
        async qty => {
            const response = await api
                .post('/v1/orders').set('Idempotency-Key', randomUUID())
                .set('Authorization', customer)
                .send({
                    items: [
                        {
                            product_id: PRODUCT_ID,
                            qty,
                        },
                    ],
                });

            expectProblemDetails(response, 422);
        },
    );

    it('rejects duplicate products', async () => {
        const response = await api
            .post('/v1/orders').set('Idempotency-Key', randomUUID())
            .set('Authorization', customer)
            .send({
                items: [
                    {
                        product_id: PRODUCT_ID,
                        qty: 1,
                    },
                    {
                        product_id: PRODUCT_ID,
                        qty: 2,
                    },
                ],
            });

        expectProblemDetails(response, 422);
    });

    it('rejects a price supplied by the customer', async () => {
        const response = await api
            .post('/v1/orders').set('Idempotency-Key', randomUUID())
            .set('Authorization', customer)
            .send({
                items: [
                    {
                        product_id: PRODUCT_ID,
                        qty: 1,
                        price_minor: 1,
                    },
                ],
            });

        expectProblemDetails(response, 422);
    });

    it('returns 404 for a missing product', async () => {
        const response = await api
            .post('/v1/orders').set('Idempotency-Key', randomUUID())
            .set('Authorization', customer)
            .send({
                items: [
                    {
                        product_id: UNKNOWN_ID,
                        qty: 1,
                    },
                ],
            });

        expectProblemDetails(response, 404);
    });

    it('returns 404 for a missing order', async () => {
        const response = await api
            .get(`/v1/orders/${UNKNOWN_ID}`)
            .set('Authorization', customer);

        expectProblemDetails(response, 404);
    });

    it('rejects a malformed order cursor', async () => {
        const response = await api
            .get('/v1/orders')
            .set('Authorization', customer)
            .query({ cursor: 'broken!' });

        expectProblemDetails(response, 400);
    });

});