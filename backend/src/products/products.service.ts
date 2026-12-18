import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { Product } from '../database/entities/product.entity';
import { Stock } from '../database/entities/stock.entity';

import {
    decodeCursor,
    encodeCursor,
    parseLimit,
} from '../common/utils/pagination';

import type {
    ProductDto,
    ProductListDto,
} from '../../../shared/dto';

type ProductRow = ProductDto & {
    created_at: string;
};

@Injectable()
export class ProductsService {

    constructor(
        @InjectRepository(Product)
        private readonly productRepository: Repository<Product>,
    ) {}

    async getProducts(
        limitValue?: string,
        cursor?: string,
    ): Promise<ProductListDto> {

        const limit = parseLimit(limitValue);

        const query = this.productRepository
            .createQueryBuilder('product')

            .innerJoin(
                Stock,
                'stock',
                'stock.product_id = product.id',
            )

            .select('product.id', 'id')
            .addSelect('product.title', 'title')
            .addSelect('product.price_minor', 'price_minor')
            .addSelect('product.currency', 'currency')
            .addSelect('stock.qty', 'stock')

            .addSelect(
                `to_char(
                    product.created_at AT TIME ZONE 'UTC',
                    'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'
                )`,
                'created_at',
            )

            .where('product.on_sale = true')

            .orderBy('product.created_at', 'DESC')
            .addOrderBy('product.id', 'DESC')

            .limit(limit + 1);

        if (cursor !== undefined) {

            const cursorData = decodeCursor(cursor);

            query.andWhere(
                `(product.created_at, product.id)
                 < (:createdAt, :id)`,
                {
                    createdAt: cursorData.created_at,
                    id: cursorData.id,
                },
            );
        }

        const rows = await query.getRawMany<ProductRow>();

        const hasNextPage = rows.length > limit;

        const products = rows.slice(0, limit);

        const lastProduct = products[products.length - 1];

        const nextCursor = hasNextPage
            ? encodeCursor({
                id: lastProduct.id,
                created_at: lastProduct.created_at,
            })
            : null;

        const items: ProductDto[] = products.map(product => ({
            id: product.id,
            title: product.title,
            price_minor: product.price_minor,
            currency: product.currency,
            stock: product.stock,
        }));

        return {
            items,
            next_cursor: nextCursor,
        };
    }
}