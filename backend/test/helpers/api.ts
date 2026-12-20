import * as request from 'supertest';

import type { Response } from 'supertest';

export const api = request('http://127.0.0.1:3000');

export const CUSTOMER_ID =
    '00000000-0000-4000-8000-000000000001';

export const SECOND_CUSTOMER_ID =
    '00000000-0000-4000-8000-000000000002';

export const MANAGER_ID =
    '00000000-0000-4000-8000-000000000003';

export const PRODUCT_ID =
    '00000000-0000-4000-8000-000000000101';

export const UNKNOWN_ID =
    'ffffffff-ffff-4fff-8fff-ffffffffffff';

export function expectProblemDetails(
    response: Response,
    expectedStatus: number,
): void {
    expect(response.status).toBe(expectedStatus);

    expect(response.headers['content-type'])
        .toMatch(/^application\/problem\+json\b/i);

    expect(response.body).toEqual(
        expect.objectContaining({
            type: expect.any(String),
            title: expect.any(String),
            status: expectedStatus,
            detail: expect.any(String),
            instance: expect.any(String),
        }),
    );

    expect(response.body.status).toBe(response.status);
}