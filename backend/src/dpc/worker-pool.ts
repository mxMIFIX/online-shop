import { BoundedQueue } from './bounded-queue';

export function readSettings(
    env: NodeJS.ProcessEnv = process.env,
) {

    function read(
        key: string,
        fallback: number,
        max: number,
    ) {

        const n = Number(env[key] ?? fallback);

        if (
            !Number.isSafeInteger(n) ||
            n < 1 ||
            n > max
        ) {
            throw new RangeError('Invalid ' + key);
        }

        return n;
    }

    return {
        workers: read('WORKERS', 3, 32),
        capacity: read('QUEUE_CAPACITY', 20, 1000),
    };
}

export class WorkerPool<T extends object> {

    private readonly queue: BoundedQueue<T>;

    private readonly workers: Promise<void>[];

    private active = 0;

    private full = 0;

    constructor(
        settings: ReturnType<typeof readSettings>,
        private readonly run: (job: T) => Promise<void>,
        private readonly onError: (
            job: T,
            error: unknown,
        ) => void,
    ) {

        this.queue = new BoundedQueue<T>(
            settings.capacity,
        );

        this.workers = Array.from(
            { length: settings.workers },
            () => this.loop(),
        );
    }

    offer(job: T) {

        const result = this.queue.offer(job);

        if (result === 'full') {
            this.full++;
        }

        return result;
    }

    metrics() {

        return {
            workers: this.workers.length,
            capacity: this.queue.capacity,
            queue_length: this.queue.size,
            in_flight: this.active,
            rejected: this.full,
        };
    }

    async drain(): Promise<void> {

        this.queue.close();

        await Promise.all(this.workers);
    }

    private async loop(): Promise<void> {

        for (;;) {

            const job = await this.queue.take();

            if (job === null) {
                return;
            }

            this.active++;

            try {

                await this.run(job);

            } catch (error) {

                this.onError(job, error);

            } finally {

                this.active--;
            }
        }
    }
}