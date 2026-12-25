import {
    Injectable,
    Logger,
    OnModuleInit,
    OnModuleDestroy,
} from '@nestjs/common';

import { DataSource } from 'typeorm';

import {
    ShopOrder,
    OrderStatus,
} from '../database/entities/order.entity';

import { OrderLine } from '../database/entities/order-line.entity';
import { Stock } from '../database/entities/stock.entity';

import { isReservationExpired } from './order-reservation';

@Injectable()
export class OrderExpirationService
    implements OnModuleInit, OnModuleDestroy {

    private readonly logger = new Logger(
        OrderExpirationService.name,
    );

    private readonly intervalMs = 10000;
    private readonly batchSize = 50;

    private timer?: NodeJS.Timeout;
    private running = false;
    private paused = false;

    get busy() {
        return this.running;
    }

    pause(): void {
        this.paused = true;
        if (this.timer) clearInterval(this.timer);
    }

    constructor(private readonly dataSource: DataSource) {}

    onModuleInit(): void {
        void this.processExpiredOrders();

        this.timer = setInterval(() => {
            void this.processExpiredOrders();
        }, this.intervalMs);
    }

    onModuleDestroy(): void {
        if (this.timer) {
            clearInterval(this.timer);
        }
    }

    private async processExpiredOrders(): Promise<void> {
        if (this.paused || this.running) return;

        this.running = true;

        try {
            const orders = await this.dataSource
                .getRepository(ShopOrder)
                .createQueryBuilder('o')
                .select(['o.id'])
                .where('o.status = :status', {
                    status: OrderStatus.HELD,
                })
                .andWhere('o.payment_id IS NULL AND o.expires_at <= CURRENT_TIMESTAMP')
                .orderBy('o.expires_at', 'ASC')
                .addOrderBy('o.id', 'ASC')
                .limit(this.batchSize)
                .getMany();

            for (const order of orders) {
                if (this.paused) break;
                try {
                    await this.expireOrder(order.id);
                } catch {
                    this.logger.error(
                        `Failed to expire order ${order.id}`,
                    );
                }
            }
        } catch {
            this.logger.error('Failed to load expired orders');
        } finally {
            this.running = false;
        }
    }

    private async expireOrder(orderId: string): Promise<void> {
        const expired = await this.dataSource.transaction(
            async manager => {

                const order = await manager
                    .getRepository(ShopOrder)
                    .createQueryBuilder('o')
                    .where('o.id = :orderId', { orderId })
                    .andWhere('o.status = :status', {
                        status: OrderStatus.HELD,
                    })
                    .andWhere('o.payment_id IS NULL AND o.expires_at <= CURRENT_TIMESTAMP')
                    .setLock('pessimistic_write')
                    .setOnLocked('skip_locked')
                    .getOne();

                if (!order) return false;

                const [clock] = await manager.query(
                    'SELECT CURRENT_TIMESTAMP AS now',
                );

                if (!isReservationExpired(
                    order.expires_at,
                    new Date(clock.now),
                )) {
                    return false;
                }

                const lines = await manager.find(OrderLine, {
                    where: {
                        order_id: order.id,
                    },
                    order: {
                        product_id: 'ASC',
                    },
                });

                for (const line of lines) {
                    const result = await manager.increment(
                        Stock,
                        { product_id: line.product_id },
                        'qty',
                        line.qty,
                    );

                    if (result.affected !== 1) {
                        throw new Error('Stock record not found');
                    }
                }

                order.status = OrderStatus.EXPIRED;

                await manager.save(order);

                return true;
            },
        );

        if (expired) {
            this.logger.log(
                `Reservation expired: ${orderId}`,
            );
        }
    }
}
