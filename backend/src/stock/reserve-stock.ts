import {
    ConflictException,
    NotFoundException,
    UnprocessableEntityException,
} from '@nestjs/common';

import { EntityManager } from 'typeorm';

import { Product } from '../database/entities/product.entity';
import { Stock } from '../database/entities/stock.entity';

export async function reserveStock(
    manager: EntityManager,
    productId: string,
    qty: number,
): Promise<Product> {

    if (!Number.isInteger(qty) || qty < 1 || qty > 100) {
        throw new UnprocessableEntityException(
            'Invalid quantity',
        );
    }

    const product = await manager.findOne(Product, {
        where: {
            id: productId,
        },
        lock: {
            mode: 'pessimistic_read',
        },
    });

    if (!product) {
        throw new NotFoundException(
            'Product not found',
        );
    }

    if (!product.on_sale) {
        throw new ConflictException(
            'Product is not available for sale',
        );
    }

    const result = await manager
        .createQueryBuilder()
        .update(Stock)
        .set({
            qty: () => 'qty - :quantity',
        })
        .where(
            'product_id = :productId AND qty >= :quantity',
            {
                productId,
                quantity: qty,
            },
        )
        .execute();

    if (result.affected !== 1) {
        throw new ConflictException(
            `Insufficient stock for ${product.title}`,
        );
    }

    return product;
}