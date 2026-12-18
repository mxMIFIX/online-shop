import type { ProblemDetailsDto } from '../../../shared/dto';

const API_URL =
    import.meta.env.VITE_API_URL || 'http://localhost:3000';

export class ApiError extends Error {

    readonly problem: ProblemDetailsDto;

    constructor(problem: ProblemDetailsDto) {
        super(problem.detail);

        this.name = 'ApiError';
        this.problem = problem;
    }
}

export async function apiRequest<T>(
    endpoint: string,
    options: RequestInit = {},
): Promise<T> {

    const response = await fetch(
        `${API_URL}${endpoint}`,
        options,
    );

    if (!response.ok) {

        const contentType =
            response.headers.get('content-type');

        if (contentType?.includes('application/problem+json')) {

            const problem: ProblemDetailsDto =
                await response.json();

            throw new ApiError(problem);
        }

        throw new Error(`HTTP error: ${response.status}`);
    }

    return response.json();
}