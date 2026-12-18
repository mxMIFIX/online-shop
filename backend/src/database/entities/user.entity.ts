import {
    Entity,
    PrimaryGeneratedColumn,
    Column
} from 'typeorm';

export enum UserRole {
    CUSTOMER = 'customer',
    MANAGER = 'manager',
}

@Entity('users')
export class User {

    @PrimaryGeneratedColumn('uuid')
    id!: string;

    @Column({ length: 120, unique: true })
    email!: string;

    @Column({
        type: 'enum',
        enum: UserRole,
        default: UserRole.CUSTOMER,
    })
    role!: UserRole;
}