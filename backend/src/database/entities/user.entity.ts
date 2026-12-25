import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    Index,
} from 'typeorm';

export enum UserRole {
    CUSTOMER = 'customer',
    MANAGER = 'manager',
}

@Entity('users')
@Index('users_email_lower_idx', { synchronize: false })
export class User {

    @PrimaryGeneratedColumn('uuid')
    id!: string;

    @Column('bigint', { default: 0, select: false })
    notification_position!: string;

    @Column({ length: 120, unique: true })
    email!: string;

    @Column({ type: 'text', nullable: true, select: false })
    password_hash!: string | null;

    @Column({
        type: 'enum',
        enum: UserRole,
        default: UserRole.CUSTOMER,
    })
    role!: UserRole;
}
