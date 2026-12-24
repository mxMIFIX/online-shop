import {
    useEffect,
    useState,
} from 'react';

import {
    ShoppingBag,
    Star,
    ArrowRight,
    LoaderCircle,
    ChevronDown,
    RefreshCw,
} from 'lucide-react';

import OrderCard from './OrderCard';

import { getOrders, getOrderById } from '../api/orders';
import { ApiError } from '../api/client';

import type { OrderDto } from '../../../shared/dto';

import '../styles/orders.css';

interface OrdersPageProps {
    userId: string;
    onCatalog: () => void;
}

const PAGE_SIZE = 5;

export default function OrdersPage({
                                       userId,
                                       onCatalog,
                                   }: OrdersPageProps) {

    const [orders, setOrders] =
        useState<OrderDto[]>([]);

    const [nextCursor, setNextCursor] =
        useState<string | null>(null);

    const [loading, setLoading] = useState(true);

    const [error, setError] = useState('');

    const [retry, setRetry] = useState(0);

    useEffect(() => {

        let active = true;

        async function loadOrders() {

            try {
                setLoading(true);
                setError('');

                const result = await getOrders(
                    userId,
                    PAGE_SIZE,
                );

                if (!active) return;

                setOrders(result.items);
                setNextCursor(result.next_cursor);

            } catch (err) {

                if (!active) return;

                setError(
                    err instanceof ApiError
                        ? err.problem.detail
                        : 'Не вдалося завантажити замовлення.',
                );

            } finally {

                if (active) {
                    setLoading(false);
                }

            }
        }

        void loadOrders();

        return () => {
            active = false;
        };

    }, [userId, retry]);

    useEffect(() => {
        let active = true;
        let refreshing = false;

        async function refreshExpiredOrders() {
            if (refreshing || document.hidden) return;

            const expired = orders.filter(order =>
                order.status === 'held' &&
                Date.parse(order.expires_at) <= Date.now(),
            );

            if (expired.length === 0) return;

            refreshing = true;

            try {
                const results = await Promise.allSettled(
                    expired.map(order =>
                        getOrderById(userId, order.id),
                    ),
                );

                if (!active) return;

                const updated = new Map<string, OrderDto>();

                for (const result of results) {
                    if (
                        result.status === 'fulfilled' &&
                        result.value.status !== 'held'
                    ) {
                        updated.set(result.value.id, result.value);
                    }
                }

                if (updated.size > 0) {
                    setOrders(previous =>
                        previous.map(order =>
                            updated.get(order.id) ?? order,
                        ),
                    );
                }
            } finally {
                refreshing = false;
            }
        }

        const timer = window.setInterval(() => {
            void refreshExpiredOrders();
        }, 5000);

        return () => {
            active = false;
            window.clearInterval(timer);
        };
    }, [orders, userId]);

    async function loadMore() {

        if (loading || !nextCursor) return;

        try {
            setLoading(true);
            setError('');

            const result = await getOrders(
                userId,
                PAGE_SIZE,
                nextCursor,
            );

            setOrders(previous => [
                ...previous,
                ...result.items,
            ]);

            setNextCursor(result.next_cursor);

        } catch (err) {

            setError(
                err instanceof ApiError
                    ? err.problem.detail
                    : 'Помилка завантаження замовлень.',
            );

        } finally {
            setLoading(false);
        }
    }

    return (
        <section className="orders-page">

            <div className="orders-heading">

                <h1 className="page-title">
                    Мої замовлення
                </h1>

                {orders.length > 0 && (

                    <span className="catalog-count">
                        Показано: {orders.length}
                    </span>

                )}

            </div>

            {loading && orders.length === 0 && (

                <div className="orders-loading">

                    <LoaderCircle
                        className="spinner"
                        size={32}
                    />

                    Завантаження замовлень...

                </div>

            )}

            {!loading && !error && orders.length === 0 && (

                <div className="orders-empty">

                    <div className="empty-cart-icon">

                        <ShoppingBag
                            size={50}
                            strokeWidth={1.5}
                        />

                        <Star
                            className="cart-star-blue"
                            size={23}
                            fill="currentColor"
                        />

                        <Star
                            className="cart-star-pink"
                            size={15}
                            fill="currentColor"
                        />

                    </div>

                    <h2>Замовлень поки немає</h2>

                    <p>
                        Тут з’являться ваші замовлення
                        після першої покупки.
                    </p>

                    <button
                        className="orders-catalog-button"
                        onClick={onCatalog}
                    >

                        Перейти до каталогу

                        <ArrowRight size={19} />

                    </button>

                </div>

            )}

            <div className="orders-list">

                {orders.map(order => (

                    <OrderCard
                        key={order.id}
                        order={order}
                        userId={userId}
                        onUpdate={updated => setOrders(previous =>
                            previous.map(item =>
                                item.id === updated.id && updated.version >= item.version
                                    ? updated : item,
                            ),
                        )}
                    />

                ))}

            </div>

            {error && (

                <div className="orders-error" role="alert">

                    <p>{error}</p>

                    <button
                        disabled={loading}
                        onClick={() => {
                            if (orders.length === 0) {
                                setRetry(value => value + 1);
                            } else {
                                void loadMore();
                            }
                        }}
                    >

                        <RefreshCw size={16} />

                        Спробувати ще раз

                    </button>

                </div>

            )}

            {nextCursor && !error && (

                <button
                    className="load-more"
                    disabled={loading}
                    onClick={loadMore}
                >

                    {loading ? (

                        <>
                            <LoaderCircle
                                className="spinner"
                                size={18}
                            />

                            Завантаження...
                        </>

                    ) : (

                        <>
                            Показати ще

                            <ChevronDown size={18} />
                        </>

                    )}

                </button>

            )}

        </section>
    );
}