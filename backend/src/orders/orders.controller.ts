import {
    Controller,
    Post,
    Get,
    Body,
    Headers,
    Res,
    HttpCode,
    HttpStatus,
    Param,
    Query,
} from '@nestjs/common';

import { afterCommitBeforeResponse } from '../common/controlled-fault';
import type { Response } from 'express';

import { OrdersService } from './orders.service';

import type {
    OrderDto,
    OrderListDto,
} from '../../../shared/dto';

@Controller('v1/orders')
export class OrdersController {

    constructor(
        private readonly ordersService: OrdersService,
    ) {}

    @Post()
    @HttpCode(HttpStatus.CREATED)
    async createOrder(
        @Headers('x-user-id') userId: string,
        @Headers('idempotency-key') key: string,
        @Body() body: unknown,
        @Res({ passthrough: true }) response: Response,
    ): Promise<OrderDto> {

        const result = await this.ordersService.createOrder(
            userId,
            body,
            key,
        );

        if (!result.replayed) afterCommitBeforeResponse();
        const order = result.body;
        response.status(result.status);
        response.setHeader('Idempotency-Replayed', String(result.replayed));

        response.location(`/v1/orders/${order.id}`);

        return order;
    }

    @Get()
    async getOrders(
        @Headers('x-user-id') userId: string,
        @Query('limit') limit?: string,
        @Query('cursor') cursor?: string,
    ): Promise<OrderListDto> {

        return this.ordersService.getOrders(
            userId,
            limit,
            cursor,
        );
    }

    @Get(':id')
    async getOrderById(
        @Headers('x-user-id') userId: string,
        @Param('id') id: string,
    ): Promise<OrderDto> {

        return this.ordersService.getOrderById(
            userId,
            id,
        );
    }
}