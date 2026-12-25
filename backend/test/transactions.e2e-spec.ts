import { login, logout } from './helpers/login';
import { randomUUID } from 'node:crypto';
import {
    api,
    UNKNOWN_ID,
    expectProblemDetails,
} from './helpers/api';

import type {
    ProductDto,
    ProductListDto,
} from '../../shared/dto';

async function getAvailableProduct(): Promise<ProductDto> {
    const response = await api
        .get('/v1/products?limit=50')
        .expect(200);

    const data: ProductListDto = response.body;

    const product = data.items.find(
        item => item.stock > 0 &&
            item.id.localeCompare(UNKNOWN_ID) < 0,
    );

    if (!product) {
        throw new Error('No available product for rollback test');
    }

    return product;
}

async function getStock(productId: string): Promise<number> {
    const response = await api
        .get('/v1/products?limit=50')
        .expect(200);

    const data: ProductListDto = response.body;

    const product = data.items.find(
        item => item.id === productId,
    );

    if (!product) {
        throw new Error('Test product not found');
    }

    return product.stock;
}

describe('Order transactions', () => {
    let customer: string;
    beforeAll(async () => { customer = await login('buyer1'); }, 10000);
    afterAll(async () => { await logout(customer); });


    it('rolls back stock changes when the second product is missing', async () => {
        const product = await getAvailableProduct();

        const stockBefore = product.stock;

        const response = await api
            .post('/v1/orders').set('Idempotency-Key', randomUUID())
            .set('Authorization', customer)
            .send({
                items: [
                    {
                        product_id: product.id,
                        qty: 1,
                    },
                    {
                        product_id: UNKNOWN_ID,
                        qty: 1,
                    },
                ],
            });

        expectProblemDetails(response, 404);

        const stockAfter = await getStock(product.id);

        expect(stockAfter).toBe(stockBefore);

        console.table({
            product: product.title,
            stockBefore,
            stockAfter,
            responseStatus: response.status,
        });
    });

});