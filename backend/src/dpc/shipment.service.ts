import { HttpException, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';

@Injectable()
export class ShipmentService {
    constructor(private readonly db: DataSource) {}

    private scope(value: unknown) {
        if (value === undefined || value === 'live') return 'live';
        if (typeof value !== 'string' || !/^test-[0-9a-f]{32}$/.test(value)) {
            throw new HttpException('Invalid shipment scope', 422);
        }
        return value;
    }

    async coordinator(value?: unknown) {
        const scope = this.scope(value);
        const key = Buffer.from('/starstore/shipping/' + scope).toString('base64');
        try {
            const response = await fetch('http://etcd:2379/v3/kv/range', {
                method: 'POST',
                body: JSON.stringify({ key }),
                headers: { 'Content-Type': 'application/json' },
                signal: AbortSignal.timeout(2500),
            });
            if (!response.ok) throw new Error();
            const data = await response.json() as { kvs?: { value: string, create_revision: string }[] };
            const entry = data.kvs?.[0];
            const [role] = await this.db.query(
                'SELECT owner,generation FROM shipment_roles WHERE scope=$1', [scope],
            );
            const owner = entry ? Buffer.from(entry.value, 'base64').toString() : null;
            const generation = entry ? String(entry.create_revision) : null;
            return {
                scope, owner, generation,
                registered: !!entry && role?.owner === owner && role.generation === generation,
            };
        } catch {
            throw new HttpException('Shipment coordination unavailable', 503);
        }
    }

    async checkHistory(value?: unknown) {
        const scope = this.scope(value);
        const [row] = await this.db.query(`
            WITH sequence AS (
                SELECT h.*,
                    lag(clock, 1, 0::bigint) OVER (ORDER BY id) AS previous_clock,
                    max(generation) FILTER (WHERE action='register' AND accepted)
                        OVER (ORDER BY id ROWS UNBOUNDED PRECEDING) AS registered,
                    count(*) FILTER (WHERE action='include' AND accepted)
                        OVER (PARTITION BY order_id ORDER BY id) AS copies
                FROM shipment_history h WHERE scope=$1
            ), checked AS (
                SELECT s.*, lag(registered) OVER (ORDER BY id) AS previous_generation
                FROM sequence s
            )
            SELECT count(c.id)::int AS records, count(c.id) FILTER (WHERE
                c.clock <> greatest(c.previous_clock,c.sent)+1
                OR c.current_generation <> coalesce(c.registered,0)
                OR (c.action='register' AND c.accepted <> (c.generation>coalesce(c.previous_generation,0)))
                OR (c.action='include' AND c.accepted AND
                    (c.copies>1 OR c.generation IS DISTINCT FROM c.registered OR NOT EXISTS (
                        SELECT 1 FROM shipment_history r WHERE r.scope=c.scope AND r.action='register'
                        AND r.accepted AND r.generation=c.generation AND r.owner=c.owner AND r.id<c.id
                    )))
            )::int AS violations
            FROM shipment_roles t LEFT JOIN checked c ON c.scope=t.scope
            WHERE t.scope=$1 GROUP BY t.scope
        `, [scope]);
        if (!row) throw new HttpException('Unknown shipment scope', 404);
        return { scope, ok: row.violations === 0, records: row.records, violations: row.violations };
    }

    async history(value?: unknown, cursor?: unknown) {
        const scope = this.scope(value);
        const after = cursor === undefined ? '0' : cursor;
        if (typeof after !== 'string' || !/^[0-9]{1,18}$/.test(after)) {
            throw new HttpException('Invalid history cursor', 422);
        }
        const rows = await this.db.query(
            'SELECT * FROM shipment_history WHERE scope=$1 AND id>$2 ORDER BY id LIMIT 201',
            [scope, after],
        );
        return { scope, items: rows.slice(0, 200), next: rows.length > 200 ? rows[199].id : null };
    }
}
