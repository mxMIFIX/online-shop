import { Index } from 'typeorm';
import {Column, Entity, PrimaryColumn, PrimaryGeneratedColumn} from 'typeorm';

@Entity('payment_operations')
export class PaymentOperation {
    @PrimaryColumn('uuid') id!: string;
    @Column('uuid') order_id!: string;
    @Column('uuid') user_id!: string;
    @Column({length: 128}) request_key!: string;
    @Column('text', {default: 'pending'}) state!: 'pending' | 'running' | 'succeeded' | 'failed';
    @Column('int', {default: 1}) version!: number;
    @Column('jsonb', {nullable: true}) result!: Record<string, unknown> | null;
    @Column('timestamptz', {default: () => 'now()'}) created_at!: Date;
}

@Entity('outbox_events')
export class OutboxEvent {
    @PrimaryGeneratedColumn('uuid') id!: string;
    @Column('text') event_type!: string;
    @Column('uuid') order_id!: string;
    @Column('int') entity_version!: number;
    @Column('uuid', {nullable: true}) operation_id!: string | null;
    @Column('text') traceparent!: string;
    @Column('timestamptz', {default: () => 'clock_timestamp()'}) created_at!: Date;
    @Column('timestamptz', {nullable: true}) published_at!: Date | null;
}

@Entity('processed_messages')
export class ProcessedMessage {
    @PrimaryColumn('text') handler!: string;
    @PrimaryColumn('uuid') event_id!: string;
    @Column('timestamptz', {default: () => 'now()'}) processed_at!: Date;
}

@Entity('notifications')
@Index('notification_feed', ['user_id', 'position'], { unique: true })
export class NotificationRecord {
    @Column({ type: 'bigint', insert: false, update: false })
    position!: string;
    @Column('timestamptz', { nullable: true }) published_at!: Date | null;
    @PrimaryGeneratedColumn('uuid') id!: string;
    @Column('uuid') user_id!: string;
    @Column('uuid', {unique: true, nullable: true}) operation_id!: string | null;
    @Column('uuid', {unique: true, nullable: true}) shipped_order_id!: string | null;
    @Column('text') message!: string;
    @Column('timestamptz', {default: () => 'now()'}) created_at!: Date;
}
