import { apiRequest } from './client';

import type {
    ProductListDto,
} from '../../../shared/dto';

export async function getProducts(
    limit = 3,
    cursor?: string,
): Promise<ProductListDto> {

    const params = new URLSearchParams();

    params.set('limit', String(limit));

    if (cursor) {
        params.set('cursor', cursor);
    }

    return apiRequest<ProductListDto>(
        `/v1/products?${params.toString()}`,
    );
}