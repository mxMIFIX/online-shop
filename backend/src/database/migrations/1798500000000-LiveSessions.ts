import { MigrationInterface, QueryRunner } from 'typeorm';

export class LiveSessions1798500000000 implements MigrationInterface {
    async up(q: QueryRunner): Promise<void> {
        await q.query(`
            ALTER TABLE web_sessions ADD COLUMN refresh_hash text UNIQUE;
            CREATE TABLE ws_tickets (
                ticket_hash text PRIMARY KEY,
                session_id uuid NOT NULL REFERENCES web_sessions(id) ON DELETE CASCADE,
                expires_at timestamptz NOT NULL
            );
            CREATE INDEX ws_ticket_expiry ON ws_tickets(expires_at);
            ALTER TABLE users ADD COLUMN notification_position bigint NOT NULL DEFAULT 0;
            ALTER TABLE notifications ADD COLUMN position bigint, ADD COLUMN published_at timestamptz;
            WITH ranked AS (
                SELECT id, row_number() OVER (PARTITION BY user_id ORDER BY created_at, id) AS n
                FROM notifications
            )
            UPDATE notifications AS n SET position = ranked.n FROM ranked WHERE n.id = ranked.id;
            UPDATE users AS u SET notification_position = h.last_position
            FROM (SELECT user_id, max(position) AS last_position FROM notifications GROUP BY user_id) h
            WHERE u.id = h.user_id;
            ALTER TABLE notifications ALTER COLUMN position SET NOT NULL;
            CREATE UNIQUE INDEX notification_feed ON notifications(user_id, position);
            CREATE FUNCTION assign_notification_position() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
                UPDATE users SET notification_position = notification_position + 1
                WHERE id = NEW.user_id RETURNING notification_position INTO NEW.position;
                RETURN NEW;
            END;
            $$;
            CREATE TRIGGER notification_sequence BEFORE INSERT ON notifications
            FOR EACH ROW EXECUTE FUNCTION assign_notification_position();
        `);
    }

    async down(q: QueryRunner): Promise<void> {
        await q.query(`
            DROP TRIGGER notification_sequence ON notifications;
            DROP FUNCTION assign_notification_position();
            ALTER TABLE notifications DROP COLUMN position, DROP COLUMN published_at;
            ALTER TABLE users DROP COLUMN notification_position;
            DROP TABLE ws_tickets;
            ALTER TABLE web_sessions DROP COLUMN refresh_hash;
        `);
    }
}
