import { useEffect, useState } from 'react';

import {
    Check,
    Star,
    ArrowRight,
    ArrowLeft,
    Clock3,
} from 'lucide-react';

import ReservationTimer from './ReservationTimer';

import { getOrderById } from '../api/orders';
import { formatPrice } from '../utils/format';

import type { OrderDto } from '../../../shared/dto';

import '../styles/order-success.css';

interface OrderSuccessProps {
    order: OrderDto;
    userId: string;
    onCatalog: () => void;
    onOrders: () => void;
}

const statusLabels = {
    held: 'Зарезервовано',
    paid: 'Оплачено',
    shipped: 'Відправлено',
    expired: 'Резерв завершено',
    cancelled: 'Скасовано',
};

export default function OrderSuccess({
                                         order,
                                         userId,
                                         onCatalog,
                                         onOrders,
                                     }: OrderSuccessProps) {

    const [status, setStatus] = useState(order.status);

    useEffect(() => {
        if (status !== 'held') return;

        let active = true;
        let refreshing = false;

        const timer = window.setInterval(async () => {
            if (
                refreshing ||
                document.hidden ||
                Date.now() < Date.parse(order.expires_at)
            ) {
                return;
            }

            refreshing = true;

            try {
                const updated = await getOrderById(
                    userId,
                    order.id,
                );

                if (active) {
                    setStatus(updated.status);
                }
            } catch {
                // Повторна перевірка на наступному інтервалі.
            } finally {
                refreshing = false;
            }
        }, 5000);

        return () => {
            active = false;
            window.clearInterval(timer);
        };
    }, [order.id, order.expires_at, status, userId]);

    const orderNumber = order.id.slice(0, 8).toUpperCase();

    const expiresAt = new Date(order.expires_at).toLocaleString(
        'uk-UA',
        {
            timeZone: 'Europe/Kyiv',
            dateStyle: 'short',
            timeStyle: 'medium',
        },
    );

    const expired = status === 'expired';

    return (
        <section className="order-success">

            <div
                className={`success-icon ${
                    expired ? 'success-icon-expired' : ''
                }`}
            >
                {expired ? (
                    <Clock3 size={48} strokeWidth={2} />
                ) : (
                    <Check size={48} strokeWidth={2.5} />
                )}

                <Star
                    className="success-star-blue"
                    size={30}
                    fill="currentColor"
                />

                <Star
                    className="success-star-pink"
                    size={20}
                    fill="currentColor"
                />
            </div>

            <h1>
                {expired
                    ? 'Час резерву минув'
                    : 'Замовлення створено!'}
            </h1>

            <p className="success-description">
                {expired
                    ? 'Товари повернуто до каталогу. Ви можете оформити нове замовлення.'
                    : 'Дякуємо, що обрали StarStore'}
            </p>

            <div className="success-details">

                <div>
                    <span>Номер замовлення</span>
                    <strong title={order.id}>
                        #{orderNumber}
                    </strong>
                </div>

                <div>
                    <span>Статус</span>
                    <strong
                        className={`success-status ${
                            expired ? 'success-status-expired' : ''
                        }`}
                    >
                        {statusLabels[status]}
                    </strong>
                </div>

                <div>
                    <span>Резерв до</span>
                    <strong>{expiresAt}</strong>
                </div>

                {status === 'held' && (
                    <div>
                        <span>Залишилось</span>
                        <ReservationTimer expiresAt={order.expires_at} />
                    </div>
                )}

                <div className="success-total">
                    <span>Сума замовлення</span>
                    <strong>
                        {formatPrice(order.total_minor)}
                    </strong>
                </div>

            </div>

            <button
                className="success-orders-button"
                onClick={onOrders}
            >
                Мої замовлення
                <ArrowRight size={19} />
            </button>

            <button
                className="success-catalog-button"
                onClick={onCatalog}
            >
                <ArrowLeft size={17} />
                Повернутися в каталог
            </button>

        </section>
    );
}