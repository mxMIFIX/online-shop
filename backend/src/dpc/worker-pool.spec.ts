import {
    WorkerPool,
    readSettings,
} from './worker-pool';

import {
    checkFraud,
    fraudDelay,
} from './order-processor';

describe('DPC workers', () => {

    it('uses defaults and rejects invalid configuration', () => {

        expect(readSettings({})).toEqual({
            workers: 3,
            capacity: 20,
        });

        expect(() =>
            readSettings({
                WORKERS: '0',
            }),
        ).toThrow();

        expect(() =>
            readSettings({
                QUEUE_CAPACITY: '1.5',
            }),
        ).toThrow();
    });

    it('uses the full delay range', () => {

        expect(fraudDelay('0000')).toBe(80);

        expect(fraudDelay('0140')).toBe(400);
    });

    it('accepts 50 and rejects 51', async () => {

        await expect(
            checkFraud('0000', 50),
        ).resolves.toBeUndefined();

        await expect(
            checkFraud('0000', 51),
        ).rejects.toThrow('Antifraud limit');
    });

    it('bounds concurrency, refuses overflow and drains', async () => {

        let release!: () => void;

        const gate = new Promise<void>(resolve => {
            release = resolve;
        });

        const done: number[] = [];

        const pool = new WorkerPool<{ id: number }>(
            {
                workers: 2,
                capacity: 1,
            },

            async job => {

                await gate;

                done.push(job.id);
            },

            jest.fn(),
        );

        for (const id of [1, 2, 3]) {

            expect(
                pool.offer({ id }),
            ).toBe('accepted');
        }

        expect(
            pool.offer({ id: 4 }),
        ).toBe('full');

        await Promise.resolve();

        expect(pool.metrics()).toMatchObject({
            in_flight: 2,
            queue_length: 1,
            rejected: 1,
        });

        const closing = pool.drain();

        expect(
            pool.offer({ id: 5 }),
        ).toBe('closed');

        release();

        await closing;

        expect(done.sort()).toEqual([1, 2, 3]);

        expect(
            pool.metrics().in_flight,
        ).toBe(0);
    });

    it('continues after an error', async () => {

        const errors = jest.fn();

        const run = jest.fn()
            .mockRejectedValueOnce(
                new Error('test'),
            )
            .mockResolvedValue(undefined);

        const pool = new WorkerPool(
            {
                workers: 1,
                capacity: 1,
            },
            run,
            errors,
        );

        pool.offer({ id: 1 });

        pool.offer({ id: 2 });

        await pool.drain();

        expect(errors).toHaveBeenCalledTimes(1);

        expect(run).toHaveBeenCalledTimes(2);
    });
});