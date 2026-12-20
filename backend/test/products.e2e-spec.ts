import {
    api,
    expectProblemDetails,
} from './helpers/api';

import type {
    ProductListDto,
} from '../../shared/dto';

describe('Products API', () => {

    it('GET /v1/products returns products', async () => {
        const response = await api
            .get('/v1/products')
            .expect(200);

        const data: ProductListDto = response.body;

        expect(Array.isArray(data.items)).toBe(true);
        expect(data.items.length).toBeGreaterThan(0);
        expect(data).toHaveProperty('next_cursor');
    });

    it('returns valid product fields', async () => {
        const response = await api
            .get('/v1/products?limit=3')
            .expect(200);

        const data: ProductListDto = response.body;

        for (const product of data.items) {
            expect(product).toEqual(
                expect.objectContaining({
                    id: expect.any(String),
                    title: expect.any(String),
                    price_minor: expect.any(Number),
                    currency: 'UAH',
                    stock: expect.any(Number),
                }),
            );

            expect(product.stock).toBeGreaterThanOrEqual(0);
            expect(product.price_minor).toBeGreaterThanOrEqual(0);
            expect(Number.isInteger(product.price_minor)).toBe(true);
        }
    });

    it('respects the requested page size', async () => {
        const response = await api
            .get('/v1/products?limit=2')
            .expect(200);

        expect(response.body.items).toHaveLength(2);
    });

    it('returns a cursor for the next page', async () => {
        const response = await api
            .get('/v1/products?limit=2')
            .expect(200);

        expect(response.body.next_cursor)
            .toEqual(expect.any(String));
    });

    it('returns all pages without duplicate products', async () => {
        const ids = new Set<string>();

        let cursor: string | null = null;
        let pages = 0;

        do {
            const query: Record<string, string> = {
                limit: '2',
            };

            if (cursor) {
                query.cursor = cursor;
            }

            const response = await api
                .get('/v1/products')
                .query(query)
                .expect(200);

            const data: ProductListDto = response.body;

            expect(data.items.length).toBeLessThanOrEqual(2);

            for (const product of data.items) {
                expect(ids.has(product.id)).toBe(false);
                ids.add(product.id);
            }

            cursor = data.next_cursor;

            pages++;

            expect(pages).toBeLessThan(100);

        } while (cursor !== null);

        expect(pages).toBeGreaterThan(1);
        expect(ids.size).toBeGreaterThanOrEqual(6);
    });

    it('rejects a malformed cursor with 400', async () => {
        const response = await api
            .get('/v1/products')
            .query({ cursor: 'invalid-cursor!' });

        expectProblemDetails(response, 400);
    });

    it.each(['0', '51', '-1', 'abc', '1.5'])(
        'rejects invalid limit %s with 422',
        async limit => {
            const response = await api
                .get('/v1/products')
                .query({ limit });

            expectProblemDetails(response, 422);
        },
    );

    it('RFC 9457: body status matches HTTP status', async () => {
        const response = await api
            .get('/v1/products?limit=0');

        expect(response.status).toBe(422);

        expect(response.body.status)
            .toBe(response.status);

        expect(response.headers['content-type'])
            .toMatch(/^application\/problem\+json\b/i);
    });

});