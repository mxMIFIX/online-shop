import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { User } from './user.entity';

@Entity('web_sessions')
export class WebSession {
    @PrimaryColumn('uuid')
    id!: string;

    @Column('uuid')
    user_id!: string;

    @ManyToOne(() => User, { nullable: false, onDelete: 'CASCADE' })
    @JoinColumn({ name: 'user_id' })
    user!: User;

    @Index('web_session_expiry')
    @Column('timestamptz')
    expires_at!: Date;
}

@Entity('login_limits')
export class LoginLimit {
    @PrimaryColumn({ length: 120 })
    email!: string;

    @Column('integer')
    attempts!: number;

    @Index('login_limit_expiry')
    @Column('timestamptz')
    reset_at!: Date;
}
