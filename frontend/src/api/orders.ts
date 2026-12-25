import { apiRequest, ApiError, orderHeaders } from './client.ts';

import type {
    CreateOrderDto,
    OrderDto,
    OrderListDto,
} from '../../../shared/dto';

export class UnknownOrderResultError extends Error {
    constructor() {
        super('Результат невідомий. Перевірте історію замовлень перед новою покупкою.');
    }
}

const storageKey = (userId: string) => 'starstore:pending-order:' + userId;

export function clearPendingOrder(userId: string): void {
    sessionStorage.removeItem(storageKey(userId));
}

function canRetry(error: unknown): boolean {
    if (error instanceof ApiError) {
        return [408, 429, 500, 502, 503, 504].includes(error.problem.status)
            || (error.problem.status === 409 &&
                error.problem.detail === 'Request is already being processed');
    }
    return error instanceof TypeError || error instanceof SyntaxError ||
        (error instanceof DOMException && ['TimeoutError', 'AbortError'].includes(error.name));
}

export async function createOrder(
    userId: string,
    order: CreateOrderDto,
): Promise<OrderDto> {
    const body = JSON.stringify(order);
    const stored = sessionStorage.getItem(storageKey(userId));
    const pending = stored
        ? JSON.parse(stored)
        : { key: crypto.randomUUID(), body, time: Date.now() };

    if (pending.body !== body || Date.now() - pending.time >= 86400000) {
        throw new UnknownOrderResultError();
    }

    sessionStorage.setItem(storageKey(userId), JSON.stringify(pending));
    const deadline = performance.now() + 15000;

    for (let attempt = 0; attempt < 4; attempt++) {
        const remaining = Math.floor(deadline - performance.now());
        if (remaining <= 0) break;

        try {
            const result = await apiRequest<OrderDto>('/v1/orders', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    ...orderHeaders(userId),
                    'Idempotency-Key': pending.key,
                },
                body,
                signal: AbortSignal.timeout(Math.min(4000, remaining)),
            });
            clearPendingOrder(userId);
            return result;
        } catch (error) {
            if (!canRetry(error)) {
                if (error instanceof ApiError) clearPendingOrder(userId);
                throw error;
            }
            if (attempt === 3) break;
            const minimum = error instanceof ApiError ? error.retryAfterMs : 0;
            const delay = Math.ceil(Math.max(minimum, 300 * 2 ** attempt * (1 + Math.random())));
            if (performance.now() + delay >= deadline) break;
            await new Promise(resolve => setTimeout(resolve, delay));
        }
    }

    throw new UnknownOrderResultError();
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
                ...orderHeaders(userId),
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
                ...orderHeaders(userId),
            },
        },
    );
}

export async function getEditableOrder(userId: string, id: string) {
    let tag = '';
    const order = await apiRequest<OrderDto>(
        '/v1/orders/' + id,
        { headers: { ...orderHeaders(userId) }, cache: 'no-store' },
        headers => { tag = headers.get('ETag') ?? ''; },
    );
    if (!tag) throw new Error('Missing order ETag');
    return { order, tag };
}

export function updateAddress(userId: string, id: string, address: string, tag: string) {
    return apiRequest<OrderDto>('/v1/orders/' + id, {
        method: 'PATCH',
        headers: {
            ...orderHeaders(userId),
            'Content-Type': 'application/json',
            'If-Match': tag,
        },
        body: JSON.stringify({ delivery_address: address }),
    });
}

export function cancelOrder(userId: string, id: string) {
    return apiRequest<OrderDto>('/v1/orders/' + id + '/cancel', {
        method: 'POST',
        headers: { ...orderHeaders(userId) },
    });
}
