import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    Check, CreateDateColumn
} from 'typeorm';

@Entity('products')
@Check('"price_minor" >= 0')
export class Product {

    @PrimaryGeneratedColumn('uuid')
    id!: string;

    @Column({ length: 200 })
    title!: string;

    @Column({ type: 'integer' })
    price_minor!: number;

    @Column({
        type: 'char',
        length: 3,
        default: 'UAH',
    })
    currency!: string;

    @Column({ default: true })
    on_sale!: boolean;

    @CreateDateColumn({ type: 'timestamptz' })
    created_at!: Date;
}