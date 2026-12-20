import {
    ChevronDown,
    Clock3,
    CircleCheck,
    Truck,
    TimerOff,
    CircleX,
    Package,
} from 'lucide-react';

import ProductImage from './ProductImage';

import {
    formatDate,
    formatPrice,
} from '../utils/format';

import type {OrderDto} from '../../../shared/dto';
import ReservationTimer from './ReservationTimer';

interface OrderCardProps {
    order: OrderDto;
}

const statuses = {
    held: {
        label: 'Зарезервовано',
        icon: Clock3,
    },
    paid: {
        label: 'Оплачено',
        icon: CircleCheck,
    },
    shipped: {
        label: 'Відправлено',
        icon: Truck,
    },
    expired: {
        label: 'Резерв завершено',
        icon: TimerOff,
    },
    cancelled: {
        label: 'Скасовано',
        icon: CircleX,
    },
};

export default function OrderCard({
                                      order,
                                  }: OrderCardProps) {

    const status = statuses[order.status];

    const StatusIcon = status.icon;

    const shortId = order.id.slice(0, 8).toUpperCase();

    const quantity = order.items.reduce(
        (sum, item) => sum + item.qty,
        0,
    );

    return (
        <details className="order-card">

            <summary className="order-card-header">

                <div className="order-main-info">

                    <strong>
                        Замовлення №{shortId}
                    </strong>

                    <span>
                        {formatDate(order.created_at)}
                    </span>

                </div>

                <div className="order-preview">

                    {order.items.slice(0, 3).map(item => (

                        <div
                            className="order-preview-image"
                            key={item.product_id}
                        >
                            <ProductImage id={item.product_id}/>
                        </div>

                    ))}

                    {order.items.length > 3 && (

                        <span className="order-preview-more">
                            +{order.items.length - 3}
                        </span>

                    )}

                </div>

                <span
                    className={`order-status order-status-${order.status}`}
                >

                    <StatusIcon size={15}/>

                    {status.label}

                </span>

                <div className="order-price-info">

                    <strong>
                        {formatPrice(order.total_minor)}
                    </strong>

                    <span>
                        {quantity} шт.
                    </span>

                </div>

                <ChevronDown
                    className="order-chevron"
                    size={20}
                />

            </summary>

            <div className="order-details">

                <div className="order-details-title">

                    <Package size={19}/>

                    Товари у замовленні

                </div>

                <div className="order-products">

                    {order.items.map(item => (

                        <div
                            className="order-product"
                            key={item.product_id}
                        >

                            <div className="order-product-image">

                                <ProductImage id={item.product_id}/>

                            </div>

                            <div className="order-product-info">

                                <strong>
                                    {item.title}
                                </strong>

                                <span>
                                    {formatPrice(item.unit_price_minor)}
                                    {' × '}
                                    {item.qty} шт.
                                </span>

                            </div>

                            <strong className="order-product-price">

                                {formatPrice(
                                    item.unit_price_minor * item.qty,
                                )}

                            </strong>

                        </div>

                    ))}

                </div>

                <div className="order-details-footer">

                    <div className="order-additional-info">

                        <span>
                            ID: {order.id}
                        </span>

                        {order.status === 'held' && (
                            <span className="order-reservation">
                                Залишилось
                                <ReservationTimer expiresAt={order.expires_at}/>
                            </span>
                        )}

                    </div>

                    <div className="order-final-price">

                        <span>Разом</span>

                        <strong>
                            {formatPrice(order.total_minor)}
                        </strong>

                    </div>

                </div>

            </div>

        </details>
    );
}