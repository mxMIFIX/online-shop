import { ShipmentRole, ShipmentRecord, ShipmentItem } from './entities/shipment.entity';
import 'dotenv/config';
import { PaymentOperation, OutboxEvent, ProcessedMessage, NotificationRecord } from './entities/payment.entity';
import { OrderEffect } from './entities/order-effect.entity';
import { WebSession, WebTicket, LoginLimit } from './entities/access.entity';

import { DataSourceOptions } from 'typeorm';
import { join } from 'node:path';

import { User } from './entities/user.entity';
import { Product } from './entities/product.entity';
import { Stock } from './entities/stock.entity';
import { ShopOrder } from './entities/order.entity';
import { OrderLine } from './entities/order-line.entity';
import { OrderRequest } from './entities/order-request.entity';

import { IdempotencyKey } from './entities/idempotency-key.entity';

export const databaseConfig: DataSourceOptions = {

    type: 'postgres',

    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    username: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,

    entities: [
        ShipmentRole, ShipmentRecord, ShipmentItem,
        PaymentOperation, OutboxEvent, ProcessedMessage, NotificationRecord,
        User,
        WebSession,
        WebTicket,
        LoginLimit,
        Product,
        Stock,
        ShopOrder,
        OrderLine,
        OrderRequest,
        OrderEffect,
        IdempotencyKey,
    ],

    migrations: [
        join(__dirname, 'migrations', '*{.ts,.js}'),
    ],

    synchronize: false,
    migrationsRun: false,
};
