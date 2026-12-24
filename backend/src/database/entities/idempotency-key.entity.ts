import {
    Check, Column, CreateDateColumn, Entity, Index,
    JoinColumn, ManyToOne, PrimaryColumn,
} from 'typeorm';
import { User } from './user.entity';
import type { OrderDto } from '../../../../shared/dto';

@Entity('idempotency_keys')
@Index('idx_idempotency_expires_at', ['expires_at'])
@Check('chk_idempotency_state', "state IN ('processing', 'completed')")
@Check('chk_idempotency_expiration', 'expires_at > created_at')
@Check('chk_idempotency_response', `
    (state = 'processing' AND response_status IS NULL AND response_body IS NULL)
    OR (state = 'completed' AND response_status IS NOT NULL AND response_body IS NOT NULL)
`)
export class IdempotencyKey {
    @PrimaryColumn('uuid')
    user_id!: string;

    @ManyToOne(() => User, { nullable: false, onDelete: 'CASCADE' })
    @JoinColumn({ name: 'user_id' })
    user!: User;

    @PrimaryColumn('varchar', { length: 80 })
    operation!: string;

    @PrimaryColumn('varchar', { length: 128 })
    key!: string;

    @Column('char', { length: 64 })
    fingerprint!: string;

    @Column('varchar', { length: 16, default: 'processing' })
    state!: 'processing' | 'completed';

    @Column('smallint', { nullable: true })
    response_status!: number | null;

    @Column('jsonb', { nullable: true })
    response_body!: OrderDto | null;

    @CreateDateColumn({ type: 'timestamptz' })
    created_at!: Date;

    @Column('timestamptz')
    expires_at!: Date;
}
