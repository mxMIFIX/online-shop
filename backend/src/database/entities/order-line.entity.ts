import {
    Entity,
    PrimaryColumn,
    Column,
    ManyToOne,
    JoinColumn,
    Check,
} from 'typeorm';

import { ShopOrder } from './order.entity';
import { Product } from './product.entity';

@Entity('order_lines')
@Check('"qty" > 0')
@Check('"unit_price_minor" >= 0')
export class OrderLine {

    @PrimaryColumn('uuid')
    order_id!: string;

    @PrimaryColumn('uuid')
    product_id!: string;

    @ManyToOne(() => ShopOrder, order => order.lines, {
        nullable: false,
        onDelete: 'CASCADE',
    })
    @JoinColumn({ name: 'order_id' })
    order!: ShopOrder;

    @ManyToOne(() => Product, {
        nullable: false,
        onDelete: 'RESTRICT',
    })
    @JoinColumn({ name: 'product_id' })
    product!: Product;

    @Column({ type: 'integer' })
    qty!: number;

    @Column({ type: 'integer' })
    unit_price_minor!: number;
}