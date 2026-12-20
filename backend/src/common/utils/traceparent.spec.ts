import { parseTraceId } from './traceparent';

describe('parseTraceId', () => {

    const traceId =
        '4bf92f3577b34da6a3ce929d0e0e4736';

    const parentId =
        '00f067aa0ba902b7';

    it('accepts a valid traceparent', () => {

        const header = `00-${traceId}-${parentId}-01`;

        expect(parseTraceId(header)).toBe(traceId);
    });

    it('accepts an unsampled trace', () => {

        const header = `00-${traceId}-${parentId}-00`;

        expect(parseTraceId(header)).toBe(traceId);
    });

    it('ignores missing traceparent', () => {

        expect(parseTraceId()).toBeNull();
    });

    it('rejects malformed traceparent', () => {

        expect(
            parseTraceId('invalid-header'),
        ).toBeNull();
    });

    it('rejects an all-zero trace ID', () => {

        const header =
            `00-${'0'.repeat(32)}-${parentId}-01`;

        expect(parseTraceId(header)).toBeNull();
    });

    it('rejects an all-zero parent ID', () => {

        const header =
            `00-${traceId}-${'0'.repeat(16)}-01`;

        expect(parseTraceId(header)).toBeNull();
    });

    it('rejects the forbidden version ff', () => {

        const header =
            `ff-${traceId}-${parentId}-01`;

        expect(parseTraceId(header)).toBeNull();
    });

    it('rejects uppercase characters', () => {

        const header =
            `00-${traceId.toUpperCase()}-${parentId}-01`;

        expect(parseTraceId(header)).toBeNull();
    });

    it('rejects extra fields', () => {

        const header =
            `00-${traceId}-${parentId}-01-extra`;

        expect(parseTraceId(header)).toBeNull();
    });
});