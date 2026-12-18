import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { Product } from '../database/entities/product.entity';
import { Stock } from '../database/entities/stock.entity';


import { ProductsService } from './products.service';
import {ProductsController} from "./products.controller";


@Module({
    imports: [
        TypeOrmModule.forFeature([
            Product,
            Stock,
        ]),
    ],

    controllers: [ProductsController],

    providers: [ProductsService],
})
export class ProductsModule {}