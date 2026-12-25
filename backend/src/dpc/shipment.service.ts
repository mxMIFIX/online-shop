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
