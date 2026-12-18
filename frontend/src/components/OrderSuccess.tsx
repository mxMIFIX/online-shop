import {
    Check,
    Star,
    ArrowRight,
    ArrowLeft,
} from 'lucide-react';

import type { OrderDto } from '../../../shared/dto';

import '../styles/order-success.css';

interface OrderSuccessProps {
    order: OrderDto;
    onCatalog: () => void;
    onOrders: () => void;
}

export default function OrderSuccess({
                                         order,
                                         onCatalog,
                                         onOrders,
                                     }: OrderSuccessProps) {

    const orderNumber = order.id
        .slice(0, 8)
        .toUpperCase();

    const total = new Intl.NumberFormat('uk-UA', {
        style: 'currency',
        currency: 'UAH',
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
    }).format(order.total_minor / 100);

    const expiresAt = new Date(
        order.expires_at,
    ).toLocaleString('uk-UA', {
        timeZone: 'Europe/Kyiv',
        dateStyle: 'short',
        timeStyle: 'medium',
    });

    return (
        <section className="order-success">

            <div className="success-icon">

                <Check
                    size={48}
                    strokeWidth={2.5}
                />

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

            <h1>Замовлення створено!</h1>

            <p className="success-description">
                Дякуємо, що обрали StarStore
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

                    <strong className="success-status">
                        Зарезервовано
                    </strong>
                </div>

                <div>
                    <span>Резерв до</span>

                    <strong>{expiresAt}</strong>
                </div>

                <div className="success-total">
                    <span>Сума замовлення</span>

                    <strong>{total}</strong>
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