import type { AuthResultDto, ProblemDetailsDto } from '../../../shared/dto';

export const API_URL = import.meta.env?.VITE_API_URL ||
    (globalThis.location?.hostname === '127.0.0.1' ? 'http://127.0.0.1:3000' : 'http://localhost:3000');

let session: { token: string; userId: string; expires: number; sid: string } | null = null;
let pending: Promise<AuthResultDto | null> | null = null;
let generation = 0;

function sessionId(token: string): string {
    const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(payload)).jti;
}

export function acceptSession(result: AuthResultDto) {
    generation++;
    session = {
        token: result.access_token, userId: result.user.id,
        expires: Date.parse(result.expires_at), sid: sessionId(result.access_token),
    };
}

export function forgetSession() {
    generation++;
    session = null;
    pending = null;
}

function expireSession() {
    forgetSession();
    window.dispatchEvent(new Event('starstore-expired'));
}

export function restoreSession(): Promise<AuthResultDto | null> {
    if (pending) return pending;
    const start = generation;
    const request = fetch(API_URL + '/v1/auth/refresh', {
        method: 'POST', credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(8000),
    }).then(async response => {
        if (start !== generation) return null;
        if (response.status === 401) {
            if (session) expireSession();
            return null;
        }
        if (!response.ok) throw new Error('Session refresh failed');
        const result: AuthResultDto = await response.json();
        if (start !== generation) return null;
        if (session && (result.user.id !== session.userId || sessionId(result.access_token) !== session.sid)) {
            expireSession();
            return null;
        }
        acceptSession(result);
        return result;
    }).finally(() => {
        if (pending === request) pending = null;
    });
    pending = request;
    return request;
}

export function orderHeaders(userId: string): Record<string, string> {
    if (!session || session.userId !== userId) throw new Error('Сеанс завершено');
    return { Authorization: 'Bearer ' + session.token };
}

export class ApiError extends Error {

    readonly problem: ProblemDetailsDto;

    readonly retryAfterMs: number;

    constructor(problem: ProblemDetailsDto, retryAfterMs = 0) {
        super(problem.detail);

        this.name = 'ApiError';
        this.problem = problem;
        this.retryAfterMs = retryAfterMs;
    }
}

export async function apiRequest<T>(
    endpoint: string,
    options: RequestInit = {},
    onHeaders?: (headers: Headers) => void,
): Promise<T> {

    const previous = session;
    if (previous && previous.expires <= Date.now() + 30000) {
        const restored = await restoreSession();
        if (!restored || !session || previous.sid !== session.sid) throw new Error('Сеанс завершено');
    }
    const active = session;
    const headers = new Headers(options.headers);
    if (active) headers.set('Authorization', 'Bearer ' + active.token);
    const response = await fetch(
        `${API_URL}${endpoint}`,
        { ...options, headers, credentials: endpoint.startsWith('/v1/auth/') ? 'include' : 'omit' },
    );

    if (response.status === 401 && active && active === session) {
        expireSession();
    }
    if (!response.ok) {

        const header = response.headers.get('Retry-After')?.trim() ?? '';
        const retryAfterMs = /^\d+$/.test(header)
            ? Number(header) * 1000
            : Math.max(0, (Date.parse(header) || 0) - Date.now());

        const contentType =
            response.headers.get('content-type');

        if (contentType?.includes('application/problem+json')) {

            const problem: ProblemDetailsDto =
                await response.json();

            throw new ApiError(problem, retryAfterMs);
        }

        throw new ApiError({
            status: response.status,
            type: 'about:blank',
            title: response.statusText || 'HTTP error',
            detail: 'HTTP ' + response.status,
            instance: endpoint,
        }, retryAfterMs);
    }

    onHeaders?.(response.headers);
    if (response.status === 204) return undefined as T;
    return response.json();
}
