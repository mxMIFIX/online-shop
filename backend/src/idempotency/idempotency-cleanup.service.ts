import {
    Injectable,
    Logger,
    OnModuleInit,
    OnModuleDestroy,
} from '@nestjs/common';

import { DataSource } from 'typeorm';

@Injectable()
export class IdempotencyCleanupService
    implements OnModuleInit, OnModuleDestroy {

    private readonly logger = new Logger(
        IdempotencyCleanupService.name,
    );

    private readonly intervalMs = 60_000;

    private readonly batchSize = 100;

    private timer?: NodeJS.Timeout;

    private running = false;

    constructor(
        private readonly dataSource: DataSource,
    ) {}

    onModuleInit(): void {

        void this.cleanup();

        this.timer = setInterval(() => {
            void this.cleanup();
        }, this.intervalMs);

        this.timer.unref();
    }

    onModuleDestroy(): void {

        if (this.timer) {
            clearInterval(this.timer);
        }
    }

    private async cleanup(): Promise<void> {

        if (this.running) {
            return;
        }

        this.running = true;

        try {

            await this.dataSource.query(
                `
                    WITH expired AS (
                        SELECT
                            user_id,
                            operation,
                            "key"
                        FROM idempotency_keys
                        WHERE expires_at <= now()
                        ORDER BY expires_at
                        LIMIT $1
                        FOR UPDATE SKIP LOCKED
                    )
                    DELETE FROM idempotency_keys AS i
                    USING expired AS e
                    WHERE i.user_id = e.user_id
                      AND i.operation = e.operation
                      AND i."key" = e."key"
                `,
                [this.batchSize],
            );

        } catch {

            this.logger.error(
                'Failed to remove expired idempotency keys',
            );

        } finally {

            this.running = false;
        }
    }
}