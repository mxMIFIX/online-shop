import {
    BadRequestException,
    UnprocessableEntityException,
} from '@nestjs/common';

export interface CursorData {
    id: string;
    created_at: string;
}

export function parseLimit(value?: string): number {

    if (value === undefined) {
        return 10;
    }

    if (typeof value !== 'string' || !/^\d+$/.test(value)) {
        throw new UnprocessableEntityException(
            'Limit must be an integer',
        );
    }

    const limit = Number(value);

    if (limit < 1 || limit > 50) {
        throw new UnprocessableEntityException(
            'Limit must be between 1 and 50',
        );
    }

    return limit;
}

export function encodeCursor(data: CursorData): string {

    return Buffer
        .from(JSON.stringify(data))
        .toString('base64url');
}

export function decodeCursor(cursor: string): CursorData {

    try {

        if (
            typeof cursor !== 'string' ||
            cursor.length > 512 ||
            !/^[A-Za-z0-9_-]+$/.test(cursor)
        ) {
            throw new Error();
        }

        const decoded = Buffer
            .from(cursor, 'base64url')
            .toString('utf8');

        const data: CursorData = JSON.parse(decoded);

        const uuidRegex =
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

        const dateRegex =
            /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

        if (
            typeof data.id !== 'string' ||
            !uuidRegex.test(data.id) ||
            typeof data.created_at !== 'string' ||
            !dateRegex.test(data.created_at) ||
            !Number.isFinite(Date.parse(data.created_at)) ||
            new Date(data.created_at).toISOString() !==
            data.created_at.slice(0, 23) + 'Z' ||
            encodeCursor(data) !== cursor
        ) {
            throw new Error();
        }

        return data;

    } catch {

        throw new BadRequestException('Invalid cursor');
    }
}