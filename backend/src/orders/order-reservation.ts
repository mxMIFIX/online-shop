export const RESERVATION_DURATION_MS = 15 * 60 * 1000;

export function calculateExpiration(createdAt: Date): Date {
    return new Date(
        createdAt.getTime() + RESERVATION_DURATION_MS,
    );
}

export function isReservationExpired(
    expiresAt: Date,
    now: Date,
): boolean {
    return now.getTime() >= expiresAt.getTime();
}