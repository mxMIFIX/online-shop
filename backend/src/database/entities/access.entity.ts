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

    @Column('text', { nullable: true, unique: true, select: false })
    refresh_hash!: string | null;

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


@Entity('ws_tickets')
export class WebTicket {
    @PrimaryColumn('text')
    ticket_hash!: string;

    @Column('uuid')
    session_id!: string;

    @ManyToOne(() => WebSession, { nullable: false, onDelete: 'CASCADE' })
    @JoinColumn({ name: 'session_id' })
    session!: WebSession;

    @Index('ws_ticket_expiry')
    @Column('timestamptz')
    expires_at!: Date;
}
