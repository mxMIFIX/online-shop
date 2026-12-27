import {
  api,
  expectProblemDetails,
} from './helpers/api';

describe('System API', () => {

  it('GET /health returns 200 and server instance', async () => {
    const response = await api
        .get('/health')
        .expect(200);

    expect(response.body.status).toBe('ok');

    expect(['app-a', 'app-b'])
        .toContain(response.body.instance);
  });

  it('preserves a caller request ID through the gateway', async () => {
    await api.get('/health').set('X-Request-ID', 'check-1234')
        .expect(200).expect('X-Request-ID', 'check-1234');
  });

  it('returns a valid X-Request-ID', async () => {
    const response = await api
        .get('/health')
        .expect(200);

    expect(response.headers['x-request-id'])
        .toMatch(/^[a-f0-9]{32}$/);
  });

  it('returns the correct X-Instance-ID', async () => {
    const response = await api
        .get('/health')
        .expect(200);

    expect(response.headers['x-instance-id'])
        .toBe(response.body.instance);
  });

  it('generates unique request identifiers', async () => {
    const responses = await Promise.all(
        Array.from(
            { length: 10 },
            () => api.get('/health').expect(200),
        ),
    );

    const ids = responses.map(
        response => response.headers['x-request-id'],
    );

    expect(new Set(ids).size).toBe(10);
  });

  it('returns 404 for an unknown route', async () => {
    const response = await api
        .get('/v1/unknown-route');

    expectProblemDetails(response, 404);

    expect(response.headers['x-request-id'])
        .toBeTruthy();
  });

});