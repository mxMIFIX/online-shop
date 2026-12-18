import { apiRequest } from './client';

import type {
    CreateOrderDto,
    OrderDto,
    OrderListDto,
} from '../../../shared/dto';

export async function createOrder(
    userId: string,
    order: CreateOrderDto,
): Promise<OrderDto> {

    return apiRequest<OrderDto>('/v1/orders', {

        method: 'POST',

        headers: {
            'Content-Type': 'application/json',
            'X-User-Id': userId,
        },

        body: JSON.stringify(order),
    });
}

export async function getOrders(
    userId: string,
    limit = 5,
    cursor?: string,
): Promise<OrderListDto> {

    const params = new URLSearchParams();

    params.set('limit', String(limit));

    if (cursor) {
        params.set('cursor', cursor);
    }

    return apiRequest<OrderListDto>(
        `/v1/orders?${params.toString()}`,
        {
            headers: {
                'X-User-Id': userId,
            },
        },
    );
}

export async function getOrderById(
    userId: string,
    orderId: string,
): Promise<OrderDto> {

    return apiRequest<OrderDto>(
        `/v1/orders/${orderId}`,
        {
            headers: {
                'X-User-Id': userId,
            },
        },
    );
}