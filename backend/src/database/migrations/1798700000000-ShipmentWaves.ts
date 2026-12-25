import { MigrationInterface, QueryRunner } from 'typeorm';

export class ShipmentWaves1798700000000 implements MigrationInterface {
    async up(q: QueryRunner): Promise<void> {
        await q.query(`
            CREATE TABLE shipment_roles (
                scope text PRIMARY KEY,
                owner text,
                generation bigint NOT NULL DEFAULT 0,
                clock bigint NOT NULL DEFAULT 0,
                fixture uuid,
                fenced boolean NOT NULL DEFAULT true,
                released boolean NOT NULL DEFAULT false,
                CHECK ((scope='live' AND fenced AND fixture IS NULL)
                    OR (scope ~ '^test-[a-f0-9]{32}$' AND fixture IS NOT NULL))
            );
            INSERT INTO shipment_roles(scope) VALUES ('live');

            CREATE TABLE shipment_history (
                id bigserial PRIMARY KEY,
                scope text NOT NULL REFERENCES shipment_roles(scope),
                action text NOT NULL CHECK(action IN ('register','include')),
                owner text NOT NULL,
                generation bigint NOT NULL,
                current_generation bigint NOT NULL,
                order_id uuid,
                wave_id uuid,
                accepted boolean NOT NULL,
                reason text NOT NULL,
                sent bigint NOT NULL,
                clock bigint NOT NULL CHECK(clock > sent),
                created_at timestamptz NOT NULL DEFAULT clock_timestamp()
            );
            CREATE INDEX shipment_feed ON shipment_history(scope,id);
            CREATE TABLE shipment_items (
                scope text NOT NULL REFERENCES shipment_roles(scope),
                wave_id uuid NOT NULL,
                order_id uuid NOT NULL,
                generation bigint NOT NULL,
                PRIMARY KEY(scope,wave_id,order_id)
            );
            CREATE INDEX shipment_lookup ON shipment_items(scope,order_id);
            CREATE UNIQUE INDEX shipment_once ON shipment_items(order_id) WHERE scope='live';

            CREATE FUNCTION shipment_apply(
                s text, actor text, token bigint, stamp bigint, item uuid, wave uuid
            ) RETURNS shipment_history LANGUAGE plpgsql AS $$
            DECLARE
                r shipment_roles%ROWTYPE;
                h shipment_history%ROWTYPE;
                why text;
            BEGIN
                SELECT * INTO STRICT r FROM shipment_roles WHERE scope=s FOR UPDATE;
                IF token IS NULL OR token<=0 OR actor IS NULL OR stamp IS NULL
                   OR stamp<0 OR (item IS NULL)<>(wave IS NULL) THEN
                    RAISE EXCEPTION 'Invalid shipment command';
                END IF;
                r.clock := greatest(r.clock,stamp)+1;
                IF item IS NULL THEN
                    IF token>r.generation THEN
                        r.generation := token;
                        r.owner := actor;
                        why := 'registered';
                    ELSE
                        why := 'obsolete_registration';
                    END IF;
                ELSIF r.fenced AND token<r.generation THEN
                    why := 'stale';
                ELSIF r.fenced AND token>r.generation THEN
                    why := 'unregistered';
                ELSIF r.fenced AND actor IS DISTINCT FROM r.owner THEN
                    why := 'wrong_owner';
                ELSIF (s='live' AND NOT EXISTS (
                    SELECT 1 FROM order_requests WHERE id=item AND state='done' AND paid_minor IS NOT NULL
                )) OR (s<>'live' AND item IS DISTINCT FROM r.fixture) THEN
                    why := 'ineligible';
                ELSIF EXISTS (
                    SELECT 1 FROM shipment_items i WHERE i.scope=s AND i.order_id=item
                    AND (i.generation=token OR i.wave_id=wave)
                ) THEN
                    why := 'duplicate';
                ELSE
                    INSERT INTO shipment_items(scope,wave_id,order_id,generation)
                    VALUES (s,wave,item,token) ON CONFLICT DO NOTHING;
                    IF FOUND THEN why := 'included'; ELSE why := 'duplicate'; END IF;
                END IF;
                UPDATE shipment_roles SET owner=r.owner,generation=r.generation,clock=r.clock WHERE scope=s;
                INSERT INTO shipment_history(scope,action,owner,generation,current_generation,
                    order_id,wave_id,accepted,reason,sent,clock)
                VALUES (s,CASE WHEN item IS NULL THEN 'register' ELSE 'include' END,
                    actor,token,r.generation,item,wave,why IN ('registered','included'),why,stamp,r.clock)
                RETURNING * INTO h;
                RETURN h;
            END;
            $$;
        `);
    }

    async down(q: QueryRunner): Promise<void> {
        await q.query(`
            DROP FUNCTION shipment_apply(text,text,bigint,bigint,uuid,uuid);
            DROP TABLE shipment_items, shipment_history, shipment_roles;
        `);
    }
}
