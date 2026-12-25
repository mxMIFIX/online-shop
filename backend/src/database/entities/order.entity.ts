import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    ManyToOne,
    OneToMany,
    JoinColumn,
    CreateDateColumn,
    VersionColumn,
    Check,
} from 'typeorm';

import { User } from './user.entity';
import { OrderLine } from './order-line.entity';

export enum OrderStatus {
    HELD = 'held',
    PAID = 'paid',
    SHIPPED = 'shipped',
    EXPIRED = 'expired',
    CANCELLED = 'cancelled',
}

@Entity('shop_orders')
@Check('chk_delivery_address', 'delivery_address IS NULL OR length(btrim(delivery_address)) > 0')
@Check('"total_minor" >= 0')
@Check('"expires_at" > "created_at"')
export class ShopOrder {

    @PrimaryGeneratedColumn('uuid')
    id!: string;

    @Column({ type: 'uuid' })
    user_id!: string;

    @ManyToOne(() => User, {
        nullable: false,
        onDelete: 'RESTRICT',
    })
    @JoinColumn({ name: 'user_id' })
    user!: User;

    @Column({ type: 'bigint' })
    total_minor!: string;

    @Column({
        type: 'char',
        length: 3,
        default: 'UAH',
    })
    currency!: string;

    @Column({
        type: 'enum',
        enum: OrderStatus,
        default: OrderStatus.HELD,
    })
    status!: OrderStatus;

    @Column({ type: 'varchar', length: 250, nullable: true })
    delivery_address!: string | null;

    @Column('uuid', { nullable: true })
    payment_id!: string | null;

    @VersionColumn()
    version!: number;

    @CreateDateColumn({ type: 'timestamptz' })
    created_at!: Date;

    @Column({ type: 'timestamptz' })
    expires_at!: Date;

    @OneToMany(() => OrderLine, line => line.order)
    lines!: OrderLine[];
}