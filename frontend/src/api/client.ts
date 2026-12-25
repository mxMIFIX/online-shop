import type { ProblemDetailsDto } from '../../../shared/dto';

const API_URL =
    import.meta.env?.VITE_API_URL || 'http://localhost:3000';

let session: { token: string; userId: string } | null = null;

export function setSessionToken(token: string, userId: string) {
    session = { token, userId };
}

export function forgetSession() {
    session = null;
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

    const active = session;
    const headers = new Headers(options.headers);
    if (active) headers.set('Authorization', 'Bearer ' + active.token);
    const response = await fetch(
        `${API_URL}${endpoint}`,
        { ...options, headers },
    );

    if (response.status === 401 && active && active === session) {
        forgetSession();
        window.dispatchEvent(new Event('starstore-expired'));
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