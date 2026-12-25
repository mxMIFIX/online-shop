import {
    Check,
    Index,
    Column,
    Entity,
    JoinColumn,
    ManyToOne,
    PrimaryColumn,
} from 'typeorm';

import { Product } from './product.entity';

export type RequestState =
    | 'queued'
    | 'processing'
    | 'done'
    | 'rejected'
    | 'failed';

@Entity('order_requests')
@Check(
    'order_requests_qty_check',
    '"qty" BETWEEN 1 AND 100',
)
@Check(
    'order_requests_state_check',
    `"state" IN ('queued','processing','done','rejected','failed')`,
)
@Check(
    'order_requests_paid_minor_check',
    '"paid_minor" >= 0',
)
@Check(
    'order_requests_currency_check',
    `"currency" = 'UAH'`,
)
@Check(
    'order_requests_check',
    `("state" = 'done') = ("paid_minor" IS NOT NULL)`,
)
@Check(
    'order_requests_check1',
    '"started_ms" >= "received_ms"',
)
@Check(
    'order_requests_check2',
    '"finished_ms" >= "started_ms"',
)
@Check(
    'order_requests_check3',
    '"delivered_ms" >= "finished_ms"',
)
export class OrderRequest {

    @PrimaryColumn('uuid', {
        primaryKeyConstraintName: 'order_requests_pkey',
    })
    id!: string;

    @Index('order_request_key', { unique: true })
    @Column('varchar', { length: 128, nullable: true, select: false })
    request_key!: string | null;

    @Column('uuid')
    product_id!: string;

    @ManyToOne(() => Product, {
        nullable: false,
    })
    @JoinColumn({
        name: 'product_id',
        foreignKeyConstraintName:
            'order_requests_product_id_fkey',
    })
    product!: Product;

    @Column('integer')
    qty!: number;

    @Column('text', {
        default: 'queued',
    })
    state!: RequestState;

    @Column('text', {
        nullable: true,
    })
    reason!: string | null;

    @Column('bigint', {
        nullable: true,
    })
    paid_minor!: string | null;

    @Column('char', {
        length: 3,
        default: 'UAH',
    })
    currency!: 'UAH';

    @Column('timestamptz', {
        default: () => 'now()',
    })
    created_at!: Date;

    @Column('double precision')
    received_ms!: number;

    @Column('double precision', {
        nullable: true,
    })
    started_ms!: number | null;

    @Column('double precision', {
        nullable: true,
    })
    finished_ms!: number | null;

    @Column('double precision', {
        nullable: true,
    })
    delivered_ms!: number | null;
}