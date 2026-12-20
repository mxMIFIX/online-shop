import { BoundedQueue } from './bounded-queue';

describe('BoundedQueue', () => {

    const a = { id: 1 };
    const b = { id: 2 };

    it('rejects invalid capacity', () => {

        for (const n of [0, -1, 1.5, NaN]) {
            expect(
                () => new BoundedQueue(n),
            ).toThrow(RangeError);
        }
    });

    it('keeps FIFO order', async () => {

        const q = new BoundedQueue(2);

        q.offer(a);
        q.offer(b);

        expect(await q.take()).toBe(a);
        expect(await q.take()).toBe(b);
    });

    it('refuses overflow and reuses capacity', async () => {

        const q = new BoundedQueue(1);

        expect(q.offer(a)).toBe('accepted');

        expect(q.offer(b)).toBe('full');

        expect(q.size).toBe(1);

        expect(await q.take()).toBe(a);

        expect(q.offer(b)).toBe('accepted');
    });

    it('delivers each job to one waiting worker', async () => {

        const q = new BoundedQueue(1);

        const first = q.take();
        const second = q.take();

        q.offer(a);
        q.offer(b);

        expect(q.size).toBe(0);

        expect(await first).toBe(a);
        expect(await second).toBe(b);
    });

    it('drains accepted jobs after closing', async () => {

        const q = new BoundedQueue(1);

        q.offer(a);

        q.close();

        expect(q.offer(b)).toBe('closed');

        expect(await q.take()).toBe(a);

        expect(await q.take()).toBeNull();
    });

    it('releases idle workers on shutdown', async () => {

        const q = new BoundedQueue(1);

        const workers = [
            q.take(),
            q.take(),
        ];

        q.close();

        expect(
            await Promise.all(workers),
        ).toEqual([null, null]);
    });
});