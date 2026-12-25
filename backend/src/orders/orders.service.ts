import { randomBytes } from 'node:crypto';
import { OutboxEvent } from '../database/entities/payment.entity';
import { IdempotencyService } from '../idempotency/idempotency.service';
import {
    Injectable,
    HttpException,
    ConflictException,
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

import { Stock } from '../database/entities/stock.entity';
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
                'Only customers can manage orders',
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
                await manager.insert(OutboxEvent, {
                    event_type: 'order.created', order_id: savedOrder.id,
                    entity_version: savedOrder.version,
                    traceparent: '00-' + randomBytes(16).toString('hex') + '-' + randomBytes(8).toString('hex') + '-01',
                });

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

    private async readOrder(
        manager: EntityManager,
        userId: string,
        orderId: string,
    ): Promise<OrderDto> {
        const order = await manager.findOne(ShopOrder, {
            where: { id: orderId, user_id: userId },
            relations: { lines: { product: true } },
        });
        if (!order) throw new NotFoundException('Order not found');
        order.lines.sort((a, b) => a.product_id.localeCompare(b.product_id));
        return this.toOrderDto(order, order.lines);
    }

    async getOrderById(userId: unknown, orderId: string): Promise<OrderDto> {
        const manager = this.dataSource.manager;
        const user = await this.getCustomer(manager, userId);
        if (!isUuid(orderId)) throw new UnprocessableEntityException('Invalid order ID');
        return this.readOrder(manager, user.id, orderId);
    }

    async updateAddress(
        userId: unknown,
        orderId: string,
        ifMatch: string | undefined,
        body: unknown,
    ): Promise<OrderDto> {
        if (!isUuid(orderId)) throw new UnprocessableEntityException('Invalid order ID');
        if (!ifMatch) throw new HttpException('If-Match is required', 428);
        if (!body || typeof body !== 'object' || Array.isArray(body) ||
            Object.keys(body).length !== 1 || !('delivery_address' in body) ||
            typeof body.delivery_address !== 'string') {
            throw new UnprocessableEntityException('Expected delivery_address');
        }
        const address = body.delivery_address.trim();
        if (!address || Array.from(body.delivery_address).length > 250 ||
            /[\p{Cc}]/u.test(body.delivery_address)) {
            throw new UnprocessableEntityException('Invalid delivery address');
        }
        return this.dataSource.transaction(async manager => {
            const user = await this.getCustomer(manager, userId);
            const result = await manager.createQueryBuilder()
                .update(ShopOrder)
                .set({ delivery_address: address, version: () => '"version" + 1' })
                .where('id = :orderId AND user_id = :owner', { orderId, owner: user.id })
                .andWhere("status = 'held' AND payment_id IS NULL AND expires_at > clock_timestamp()")
                .andWhere(`('"' || id::text || ':' || version::text || '"') = :tag`, { tag: ifMatch })
                .execute();

            const order = await this.readOrder(manager, user.id, orderId);
            if (result.affected !== 1) {
                if (this.etag(order) !== ifMatch) {
                    throw new HttpException('Order version has changed', 412);
                }
                throw new ConflictException('Order is no longer editable');
            }
            return order;
        });
    }

    etag(order: OrderDto): string {
        return '"' + order.id + ':' + order.version + '"';
    }

    async cancel(userId: unknown, orderId: string): Promise<OrderDto> {
        if (!isUuid(orderId)) throw new UnprocessableEntityException('Invalid order ID');
        return this.dataSource.transaction(async manager => {
            const user = await this.getCustomer(manager, userId);
            const result = await manager.createQueryBuilder()
                .update(ShopOrder)
                .set({ status: OrderStatus.CANCELLED, version: () => '"version" + 1' })
                .where('id = :orderId AND user_id = :owner', { orderId, owner: user.id })
                .andWhere("status = 'held' AND payment_id IS NULL AND expires_at > clock_timestamp()")
                .execute();

            const order = await this.readOrder(manager, user.id, orderId);
            if (result.affected !== 1) {
                if (order.status === OrderStatus.CANCELLED) return order;
                throw new ConflictException('Only active reservations can be cancelled');
            }
            for (const item of order.items) {
                const restored = await manager.increment(
                    Stock, { product_id: item.product_id }, 'qty', item.qty,
                );
                if (restored.affected !== 1) throw new Error('Stock record not found');
            }
            return order;
        });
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
            payment_id: order.payment_id ?? null,
            delivery_address: order.delivery_address ?? null,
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