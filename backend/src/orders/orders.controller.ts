import {
    Controller,
    Post,
    Patch,
    Get,
    Body,
    Headers,
    Res,
    HttpCode,
    HttpStatus,
    Param,
    Query,
    UnprocessableEntityException,
} from '@nestjs/common';

import { CurrentUserId } from '../auth/access.module';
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
        @CurrentUserId() userId: string,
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

        return this.sendOrder(order, response);
    }

    @Get()
    async getOrders(
        @CurrentUserId() userId: string,
        @Query('limit') limit?: string,
        @Query('cursor') cursor?: string,
    ): Promise<OrderListDto> {

        return this.ordersService.getOrders(
            userId,
            limit,
            cursor,
        );
    }

    private sendOrder(order: OrderDto, response: Response): OrderDto {
        response.setHeader('ETag', this.ordersService.etag(order));
        response.setHeader('Cache-Control', 'private, no-store');
        return order;
    }

    @Get(':id')
    async getOrderById(
        @CurrentUserId() userId: string,
        @Param('id') id: string,
        @Res({ passthrough: true }) response: Response,
    ): Promise<OrderDto> {
        const order = await this.ordersService.getOrderById(userId, id);
        return this.sendOrder(order, response);
    }

    @Patch(':id')
    async updateAddress(
        @CurrentUserId() userId: string,
        @Param('id') id: string,
        @Headers('if-match') tag: string | undefined,
        @Body() body: unknown,
        @Res({ passthrough: true }) response: Response,
    ): Promise<OrderDto> {
        const order = await this.ordersService.updateAddress(userId, id, tag, body);
        return this.sendOrder(order, response);
    }

    @Post(':id/cancel')
    @HttpCode(HttpStatus.OK)
    async cancel(
        @Body() body: unknown,
        @CurrentUserId() userId: string,
        @Param('id') id: string,
        @Res({ passthrough: true }) response: Response,
    ): Promise<OrderDto> {
        if (body != null && (typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length)) {
            throw new UnprocessableEntityException('Cancellation accepts no fields');
        }
        const order = await this.ordersService.cancel(userId, id);
        return this.sendOrder(order, response);
    }
}
