import { randomUUID } from 'node:crypto';
import {
    api,
    CUSTOMER_ID,
    MANAGER_ID,
    PRODUCT_ID,
    UNKNOWN_ID,
    expectProblemDetails,
} from './helpers/api';

import type {
    OrderListDto,
} from '../../shared/dto';

describe('Orders API', () => {

    it('GET /v1/orders returns customer orders', async () => {
        const response = await api
            .get('/v1/orders')
            .set('X-User-Id', CUSTOMER_ID)
            .expect(200);

        const data: OrderListDto = response.body;

        expect(Array.isArray(data.items)).toBe(true);
        expect(data).toHaveProperty('next_cursor');
    });

    it('rejects missing X-User-Id', async () => {
        const response = await api
            .get('/v1/orders');

        expectProblemDetails(response, 422);
    });

    it('rejects an invalid user identifier', async () => {
        const response = await api
            .get('/v1/orders')
            .set('X-User-Id', 'invalid-id');

        expectProblemDetails(response, 422);
    });

    it('returns 404 for a missing user', async () => {
        const response = await api
            .get('/v1/orders')
            .set('X-User-Id', UNKNOWN_ID);

        expectProblemDetails(response, 404);
    });

    it('rejects order creation by a manager', async () => {
        const response = await api
            .post('/v1/orders').set('Idempotency-Key', randomUUID())
            .set('X-User-Id', MANAGER_ID)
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
            .set('X-User-Id', CUSTOMER_ID)
            .send({ items: [] });

        expectProblemDetails(response, 422);
    });

    it.each([0, -1, 101, 1.5, '2'])(
        'rejects invalid quantity %s',
        async qty => {
            const response = await api
                .post('/v1/orders').set('Idempotency-Key', randomUUID())
                .set('X-User-Id', CUSTOMER_ID)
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
            .set('X-User-Id', CUSTOMER_ID)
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
            .set('X-User-Id', CUSTOMER_ID)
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
            .set('X-User-Id', CUSTOMER_ID)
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
            .set('X-User-Id', CUSTOMER_ID);

        expectProblemDetails(response, 404);
    });

    it('rejects a malformed order cursor', async () => {
        const response = await api
            .get('/v1/orders')
            .set('X-User-Id', CUSTOMER_ID)
            .query({ cursor: 'broken!' });

        expectProblemDetails(response, 400);
    });

});