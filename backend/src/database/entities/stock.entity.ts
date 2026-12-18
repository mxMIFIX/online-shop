import {
    Entity,
    PrimaryColumn,
    Column,
    OneToOne,
    JoinColumn,
    Check
} from 'typeorm';

import { Product } from './product.entity';

@Entity('stock')
@Check('"qty" >= 0')
export class Stock {

    @PrimaryColumn('uuid')
    product_id!: string;

    @OneToOne(() => Product, {
        nullable: false,
        onDelete: 'RESTRICT',
    })
    @JoinColumn({ name: 'product_id' })
    product!: Product;

    @Column({
        type: 'integer',
        default: 0,
    })
    qty!: number;
}