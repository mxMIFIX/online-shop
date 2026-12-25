import { Column, Entity, PrimaryColumn, PrimaryGeneratedColumn } from 'typeorm';

@Entity('shipment_roles')
export class ShipmentRole {
    @PrimaryColumn('text') scope!: string;
    @Column('text', { nullable: true }) owner!: string | null;
    @Column('bigint', { default: 0 }) generation!: string;
    @Column('bigint', { default: 0 }) clock!: string;
    @Column('uuid', { nullable: true }) fixture!: string | null;
    @Column('boolean', { default: true }) fenced!: boolean;
    @Column('boolean', { default: false }) released!: boolean;
}

@Entity('shipment_history')
export class ShipmentRecord {
    @PrimaryGeneratedColumn({ type: 'bigint' }) id!: string;
    @Column('text') scope!: string;
    @Column('text') action!: 'register' | 'include';
    @Column('text') owner!: string;
    @Column('bigint') generation!: string;
    @Column('bigint') current_generation!: string;
    @Column('uuid', { nullable: true }) order_id!: string | null;
    @Column('uuid', { nullable: true }) wave_id!: string | null;
    @Column('boolean') accepted!: boolean;
    @Column('text') reason!: string;
    @Column('bigint') sent!: string;
    @Column('bigint') clock!: string;
    @Column('timestamptz', { default: () => 'clock_timestamp()' }) created_at!: Date;
}

@Entity('shipment_items')
export class ShipmentItem {
    @PrimaryColumn('text') scope!: string;
    @PrimaryColumn('uuid') wave_id!: string;
    @PrimaryColumn('uuid') order_id!: string;
    @Column('bigint') generation!: string;
}
