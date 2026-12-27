import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';

import type {
    Request,
    Response,
    NextFunction,
} from 'express';

import { parseTraceId } from '../utils/traceparent';

const REQUEST_ID_PATTERN = /^[a-zA-Z0-9._:-]{1,128}$/;

function getRequestId(request: Request): string {

    const incomingId = request.get('X-Request-ID');

    if (
        incomingId &&
        REQUEST_ID_PATTERN.test(incomingId)
    ) {
        return incomingId;
    }

    return randomUUID().replace(/-/g, '');
}

export function requestLogger(
    request: Request,
    response: Response,
    next: NextFunction,
): void {

    const startedAt = performance.now();
    const timestamp = new Date().toISOString();

    const instanceId =
        process.env.INSTANCE_ID ?? 'local';

    const requestId = getRequestId(request);

    const traceId = parseTraceId(
        request.get('traceparent'),
    );

    response.locals.traceId = traceId ?? randomUUID().replace(/-/g, '');
    response.setHeader('X-Request-ID', requestId);
    response.setHeader('X-Instance-ID', instanceId);

    let logged = false;

    function writeLog(aborted: boolean): void {

        if (logged) return;

        logged = true;

        const duration = performance.now() - startedAt;

        const route =
            typeof request.route?.path === 'string'
                ? request.route.path
                : request.method === 'OPTIONS'
                    ? 'CORS_PREFLIGHT'
                    : 'UNMATCHED';

        const log = {
            timestamp,
            request_id: requestId,
            trace_id: request.path.endsWith('/payments') ? response.locals.traceId : traceId,
            instance: instanceId,
            method: request.method,
            route,
            status: aborted ? 499 : response.statusCode,
            duration_ms: Number(duration.toFixed(2)),
            aborted,
        };

        process.stdout.write(
            JSON.stringify(log) + '\n',
        );
    }

    response.once('finish', () => {
        writeLog(false);
    });

    response.once('close', () => {
        writeLog(!response.writableFinished);
    });

    next();
}