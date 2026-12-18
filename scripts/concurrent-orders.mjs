const API_URL =
    process.env.API_URL || 'http://localhost:3000';

const PRODUCT_ID =
    '00000000-0000-4000-8000-000000000999';

const USER_ID =
    '00000000-0000-4000-8000-000000000001';

const REQUESTS = Number(process.env.REQUESTS || 100);

async function createOrder() {

    try {

        const response = await fetch(
            `${API_URL}/v1/orders`,
            {
                method: 'POST',

                headers: {
                    'Content-Type': 'application/json',
                    'X-User-Id': USER_ID,
                },

                body: JSON.stringify({
                    items: [
                        {
                            product_id: PRODUCT_ID,
                            qty: 1,
                        },
                    ],
                }),

                signal: AbortSignal.timeout(30000),
            },
        );

        await response.text();

        return response.status;

    } catch {
        return 0;
    }
}

async function runTest() {

    const start = performance.now();

    const requests = Array.from(
        { length: REQUESTS },
        () => createOrder(),
    );

    const results = await Promise.all(requests);

    const duration = performance.now() - start;

    const successful = results.filter(
        status => status === 201,
    ).length;

    const rejected = results.filter(
        status => status === 409,
    ).length;

    const errors = REQUESTS - successful - rejected;

    console.table({
        totalRequests: REQUESTS,
        successfulOrders: successful,
        rejectedOrders: rejected,
        unexpectedErrors: errors,
        durationMs: Math.round(duration),
    });

    if (
        successful !== 10 ||
        rejected !== REQUESTS - 10 ||
        errors !== 0
    ) {
        console.error('Unexpected HTTP results');
        process.exitCode = 1;
    }
}

await runTest();