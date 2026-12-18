import { UnprocessableEntityException } from '@nestjs/common';

import type {
    CreateOrderDto,
} from '../../../shared/dto';

export function isUuid(value: unknown): value is string {

    const uuidRegex =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    return typeof value === 'string'
        && uuidRegex.test(value);
}

export function validateOrder(body: unknown): CreateOrderDto {

    if (
        !body ||
        typeof body !== 'object' ||
        !('items' in body) ||
        !Array.isArray(body.items) ||
        Object.keys(body).length !== 1
    ) {
        throw new UnprocessableEntityException(
            'Invalid order structure',
        );
    }

    if (body.items.length < 1 || body.items.length > 50) {
        throw new UnprocessableEntityException(
            'Order must contain between 1 and 50 items',
        );
    }

    const productIds = new Set<string>();

    const items: CreateOrderDto['items'] = [];

    for (const item of body.items) {

        if (
            !item ||
            typeof item !== 'object' ||
            Object.keys(item).length !== 2 ||
            !isUuid(item.product_id)
        ) {
            throw new UnprocessableEntityException(
                'Invalid product data',
            );
        }

        if (
            !Number.isInteger(item.qty) ||
            item.qty < 1 ||
            item.qty > 100
        ) {
            throw new UnprocessableEntityException(
                'Quantity must be between 1 and 100',
            );
        }

        const productId = item.product_id.toLowerCase();

        if (productIds.has(productId)) {
            throw new UnprocessableEntityException(
                'Duplicate product in order',
            );
        }

        productIds.add(productId);

        items.push({
            product_id: productId,
            qty: item.qty,
        });
    }

    return { items };
}