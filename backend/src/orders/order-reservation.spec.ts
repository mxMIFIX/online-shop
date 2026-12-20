import {
    calculateExpiration,
    isReservationExpired,
} from './order-reservation';

describe('Order reservation rules', () => {

    const createdAt = new Date('2026-12-20T12:00:00.000Z');
    const expiresAt = new Date('2026-12-20T12:15:00.000Z');

    it('reserves products for exactly 15 minutes', () => {
        expect(calculateExpiration(createdAt)).toEqual(expiresAt);
    });

    it('does not modify the original creation date', () => {
        const originalTime = createdAt.getTime();

        calculateExpiration(createdAt);

        expect(createdAt.getTime()).toBe(originalTime);
    });

    it('keeps reservation active before expiration', () => {
        const now = new Date('2026-12-20T12:10:00.000Z');

        expect(isReservationExpired(expiresAt, now)).toBe(false);
    });

    it('keeps reservation active one millisecond before expiration', () => {
        const now = new Date('2026-12-20T12:14:59.999Z');

        expect(isReservationExpired(expiresAt, now)).toBe(false);
    });

    it('expires reservation exactly at the deadline', () => {
        expect(isReservationExpired(expiresAt, expiresAt)).toBe(true);
    });

    it('expires reservation after the deadline', () => {
        const now = new Date('2026-12-20T12:15:00.001Z');

        expect(isReservationExpired(expiresAt, now)).toBe(true);
    });

    it('handles expiration across midnight', () => {
        const created = new Date('2026-12-20T23:55:00.000Z');

        expect(calculateExpiration(created).toISOString())
            .toBe('2026-12-21T00:10:00.000Z');
    });

    it('compares equivalent timestamps in different time zones', () => {
        const now = new Date('2026-12-20T14:15:00+02:00');

        expect(isReservationExpired(expiresAt, now)).toBe(true);
    });

});