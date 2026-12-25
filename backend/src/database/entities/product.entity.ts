import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    Check, CreateDateColumn, ManyToOne, JoinColumn, Index
} from 'typeorm';

@Entity('products')
@Check('"price_minor" >= 0')
@Check('variant_shape', `
    (parent_id IS NULL AND variant_size IS NULL AND variant_color IS NULL)
    OR (parent_id IS NOT NULL AND id <> parent_id AND NOT on_sale AND NOT variants_enabled
        AND variant_size IS NOT NULL AND variant_color IS NOT NULL
        AND length(trim(variant_size)) > 0 AND length(trim(variant_color)) > 0)
`)
@Index('variant_attributes', ['parent_id', 'variant_size', 'variant_color'], {
    unique: true, where: 'parent_id IS NOT NULL',
})
export class Product {
    @Column('uuid', { nullable: true })
    parent_id!: string | null;

    @ManyToOne(() => Product, { nullable: true, onDelete: 'RESTRICT' })
    @JoinColumn({ name: 'parent_id' })
    parent?: Product | null;

    @Column({ type: 'varchar', length: 32, nullable: true })
    variant_size!: string | null;

    @Column({ type: 'varchar', length: 32, nullable: true })
    variant_color!: string | null;

    @Column({ default: false })
    variants_enabled!: boolean;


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
