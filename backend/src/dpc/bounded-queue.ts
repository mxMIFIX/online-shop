export type OfferResult = 'accepted' | 'full' | 'closed';

export class BoundedQueue<T extends object> {

    private readonly items: T[] = [];

    private readonly waiters: Array<
        (item: T | null) => void
    > = [];

    private closed = false;

    constructor(readonly capacity: number) {

        if (!Number.isSafeInteger(capacity) || capacity < 1) {
            throw new RangeError('Invalid QUEUE_CAPACITY');
        }
    }

    get size(): number {
        return this.items.length;
    }

    offer(item: T): OfferResult {

        if (this.closed) {
            return 'closed';
        }

        const worker = this.waiters.shift();

        if (worker) {
            worker(item);
            return 'accepted';
        }

        if (this.size >= this.capacity) {
            return 'full';
        }

        this.items.push(item);

        return 'accepted';
    }

    take(): Promise<T | null> {

        if (this.size > 0) {
            return Promise.resolve(this.items.shift()!);
        }

        if (this.closed) {
            return Promise.resolve(null);
        }

        return new Promise(resolve => {
            this.waiters.push(resolve);
        });
    }

    close(): void {

        this.closed = true;

        for (const resolve of this.waiters.splice(0)) {
            resolve(null);
        }
    }
}