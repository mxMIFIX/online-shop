import { IdempotencyService } from '../idempotency/idempotency.service';
import {
    Injectable,
    NotFoundException,
    ForbiddenException,
    UnprocessableEntityException,
} from '@nestjs/common';
import {In} from 'typeorm';
import { calculateExpiration } from './order-reservation';
import {DataSource, EntityManager} from 'typeorm';

import {
    User,
    UserRole,
} from '../database/entities/user.entity';

import {
    ShopOrder,
    OrderStatus,
} from '../database/entities/order.entity';

import {
    OrderLine,
} from '../database/entities/order-line.entity';

import {reserveStock} from '../stock/reserve-stock';

import {
    validateOrder,
    isUuid,
} from './order.validation';

import type {
    OrderDto,
    OrderListDto,
} from '../../../shared/dto';
import {decodeCursor, encodeCursor, parseLimit} from "../common/utils/pagination";

@Injectable()
export class OrdersService {

    constructor(
        private readonly dataSource: DataSource,
        private readonly idempotency: IdempotencyService,
    ) {
    }

    private async getCustomer(
        manager: EntityManager,
        userId: unknown,
    ): Promise<User> {

        if (!isUuid(userId)) {
            throw new UnprocessableEntityException(
                'Invalid X-User-Id',
            );
        }

        const user = await manager.findOneBy(User, {
            id: userId,
        });

        if (!user) {
            throw new NotFoundException(
                'User not found',
            );
        }

        if (user.role !== UserRole.CUSTOMER) {
            throw new ForbiddenException(
                'Only customers can create orders',
            );
        }

        return user;
    }

    async createOrder(
        userId: unknown,
        body: unknown,
        keyValue: unknown,
    ) {
        const key = this.idempotency.validateKey(keyValue);

        const dto = validateOrder(body);

        return this.dataSource.transaction('READ COMMITTED', async manager => {
            const customer = await this.getCustomer(manager, userId);

            return this.idempotency.createOrder(manager, customer.id, key, dto, async () => {
                const items = [...dto.items].sort((a, b) =>
                    a.product_id.localeCompare(b.product_id),
                );

                const lines: OrderLine[] = [];

                let total = 0;

                for (const item of items) {

                    const product = await reserveStock(
                        manager,
                        item.product_id,
                        item.qty,
                    );

                    const line = manager.create(OrderLine, {
                        product_id: product.id,
                        product,
                        qty: item.qty,
                        unit_price_minor: product.price_minor,
                    });

                    total += product.price_minor * item.qty;

                    lines.push(line);
                }

                const createdAt = new Date();
                const expiresAt = calculateExpiration(createdAt);

                const order = manager.create(ShopOrder, {
                    user_id: customer.id,
                    total_minor: String(total),
                    currency: 'UAH',
                    status: OrderStatus.HELD,
                    created_at: createdAt,
                    expires_at: expiresAt,
                });

                const savedOrder = await manager.save(order);

                for (const line of lines) {
                    line.order_id = savedOrder.id;
                }

                await manager.insert(OrderLine, lines);

                return this.toOrderDto(savedOrder, lines);
            });
        });
    }

    async getOrders(
        userId: unknown,
        limitValue?: string,
        cursor?: string,
    ): Promise<OrderListDto> {

        const customer = await this.getCustomer(
            this.dataSource.manager,
            userId,
        );

        const limit = parseLimit(limitValue);

        const query = this.dataSource
            .getRepository(ShopOrder)
            .createQueryBuilder('o')

            .addSelect(
                `to_char(
                o.created_at AT TIME ZONE 'UTC',
                'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'
            )`,
                'cursor_date',
            )

            .where('o.user_id = :userId', {
                userId: customer.id,
            })

            .orderBy('o.created_at', 'DESC')
            .addOrderBy('o.id', 'DESC')

            .limit(limit + 1);

        if (cursor !== undefined) {

            const cursorData = decodeCursor(cursor);

            query.andWhere(
                `(o.created_at, o.id) < (:createdAt, :id)`,
                {
                    createdAt: cursorData.created_at,
                    id: cursorData.id,
                },
            );
        }

        const { entities, raw } =
            await query.getRawAndEntities();

        const hasNextPage = entities.length > limit;

        const orders = entities.slice(0, limit);

        if (orders.length === 0) {
            return {
                items: [],
                next_cursor: null,
            };
        }

        const orderIds = orders.map(order => order.id);

        const lines = await this.dataSource.manager.find(
            OrderLine,
            {
                where: {
                    order_id: In(orderIds),
                },
                relations: {
                    product: true,
                },
            },
        );

        const items = orders.map(order => {

            const orderLines = lines.filter(
                line => line.order_id === order.id,
            );

            return this.toOrderDto(order, orderLines);
        });

        const lastIndex = orders.length - 1;

        const nextCursor = hasNextPage
            ? encodeCursor({
                id: orders[lastIndex].id,
                created_at: raw[lastIndex].cursor_date,
            })
            : null;

        return {
            items,
            next_cursor: nextCursor,
        };
    }
    async getOrderById(
        userId: unknown,
        orderId: string,
    ): Promise<OrderDto> {

        const customer = await this.getCustomer(
            this.dataSource.manager,
            userId,
        );

        if (!isUuid(orderId)) {
            throw new UnprocessableEntityException(
                'Invalid order ID',
            );
        }

        const order = await this.dataSource.manager.findOne(
            ShopOrder,
            {
                where: {
                    id: orderId,
                    user_id: customer.id,
                },
                relations: {
                    lines: {
                        product: true,
                    },
                },
            },
        );

        if (!order) {
            throw new NotFoundException(
                'Order not found',
            );
        }

        return this.toOrderDto(order, order.lines);
    }

    private toOrderDto(
        order: ShopOrder,
        lines: OrderLine[],
    ): OrderDto {

        return {
            id: order.id,
            status: order.status,
            total_minor: Number(order.total_minor),
            currency: 'UAH',
            version: order.version,
            created_at: order.created_at.toISOString(),
            expires_at: order.expires_at.toISOString(),

            items: lines.map(line => ({
                product_id: line.product_id,
                title: line.product.title,
                qty: line.qty,
                unit_price_minor: line.unit_price_minor,
            })),
        };
    }
}