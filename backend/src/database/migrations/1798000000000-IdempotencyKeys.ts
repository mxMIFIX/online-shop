import { MigrationInterface, QueryRunner } from 'typeorm';

export class IdempotencyKeys1798000000000 implements MigrationInterface {
    async up(q: QueryRunner): Promise<void> {
        await q.query(`
            CREATE TABLE idempotency_keys (
                user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                operation varchar(80) NOT NULL,
                "key" varchar(128) NOT NULL,
                fingerprint char(64) NOT NULL,
                state varchar(16) NOT NULL DEFAULT 'processing',
                response_status smallint,
                response_body jsonb,
                created_at timestamptz NOT NULL DEFAULT now(),
                expires_at timestamptz NOT NULL,
                PRIMARY KEY (user_id, operation, "key"),
                CONSTRAINT chk_idempotency_state CHECK (state IN ('processing', 'completed')),
                CONSTRAINT chk_idempotency_expiration CHECK (expires_at > created_at),
                CONSTRAINT chk_idempotency_response CHECK (
                    (state = 'processing' AND response_status IS NULL AND response_body IS NULL)
                    OR (state = 'completed' AND response_status IS NOT NULL AND response_body IS NOT NULL)
                )
            )
        `);
        await q.query('CREATE INDEX idx_idempotency_expires_at ON idempotency_keys (expires_at)');
    }

    async down(q: QueryRunner): Promise<void> {
        await q.query('DROP TABLE idempotency_keys');
    }
}
