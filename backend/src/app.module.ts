import { AccessModule } from './auth/access.module';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';

import { AppController } from './app.controller';
import { databaseConfig } from './database/database.config';

import { ProductsModule } from './products/products.module';
import {OrdersModule} from "./orders/orders.module";

@Module({
    imports: [
        ConfigModule.forRoot({
            isGlobal: true,
        }),

        TypeOrmModule.forRoot(databaseConfig),

        AccessModule,
        ProductsModule,
        OrdersModule,
    ],

    controllers: [AppController],
})
export class AppModule {}