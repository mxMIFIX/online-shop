import { IdempotencyService } from '../idempotency/idempotency.service';
import { PaymentsController } from './payments.controller';
import { Module } from '@nestjs/common';

import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { OrderExpirationService } from './order-expiration.service';

@Module({
    controllers: [OrdersController, PaymentsController],
    providers: [
        IdempotencyService,
        OrdersService,
        OrderExpirationService,
    ],
})
export class OrdersModule {}