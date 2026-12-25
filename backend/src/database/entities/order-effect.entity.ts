import { Check, Column, CreateDateColumn, Entity, JoinColumn, OneToOne, PrimaryColumn } from 'typeorm';
import { OrderRequest } from './order-request.entity';

@Entity('order_effects')
@Check('order_effects_decision_check', "decision IN ('done','rejected')")
@Check('order_effects_paid_minor_check', 'paid_minor >= 0')
@Check('order_effects_deliveries_check', 'deliveries > 0')
@Check('order_effects_check', "(decision = 'done') = (paid_minor IS NOT NULL)")
export class OrderEffect {
    @PrimaryColumn('uuid')
    order_id!: string;

    @OneToOne(() => OrderRequest, { nullable: false, onDelete: 'CASCADE' })
    @JoinColumn({ name: 'order_id', foreignKeyConstraintName: 'order_effects_order_id_fkey' })
    request!: OrderRequest;

    @Column('text')
    decision!: 'done' | 'rejected';

    @Column('bigint', { nullable: true })
    paid_minor!: string | null;

    @Column('text', { nullable: true })
    reason!: string | null;

    @Column('integer', { default: 1 })
    deliveries!: number;

    @Column('uuid')
    first_execution!: string;

    @Column('uuid')
    last_execution!: string;

    @CreateDateColumn({ type: 'timestamptz' })
    created_at!: Date;
}
