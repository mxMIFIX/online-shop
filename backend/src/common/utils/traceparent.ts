const TRACEPARENT_PATTERN =
    /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/;

export function parseTraceId(
    traceparent?: string,
): string | null {

    if (!traceparent) {
        return null;
    }

    const match = TRACEPARENT_PATTERN.exec(traceparent);

    if (!match) {
        return null;
    }

    const traceId = match[1];
    const parentId = match[2];

    if (
        traceId === '0'.repeat(32) ||
        parentId === '0'.repeat(16)
    ) {
        return null;
    }

    return traceId;
}