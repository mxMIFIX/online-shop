import { label } from '../utils/catalog';
import { useEffect, useRef, useState } from 'react';
import type { components } from '../../../shared/api';
import { ApiError, apiRequest, orderHeaders } from '../api/client';
import { getEditableOrder, updateAddress, cancelOrder } from '../api/orders';
import '../styles/order-payment.css';
import {
    CreditCard, LoaderCircle, MapPin,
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
    userId: string;
    onUpdate: (updated: OrderDto) => void;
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

export default function OrderCard({ order, userId, onUpdate }: OrderCardProps) {
    const paymentDialog = useRef<HTMLDialogElement>(null);
    const [panel, setPanel] = useState<'view' | 'edit' | 'confirm'>('view');
    const [draft, setDraft] = useState('');
    const [tag, setTag] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');

    const storageKey = 'starstore:payment:' + userId + ':' + order.id;
    const [paymentKey, setPaymentKey] = useState(() => sessionStorage.getItem(storageKey));
    const [operation, setOperation] = useState(order.payment_id);
    const [paused, setPaused] = useState(false);
    const paying = Boolean(paymentKey || operation || order.payment_id);

    useEffect(() => {
        if (paused || order.status !== 'held' || !paying) return;
        const controller = new AbortController();
        const signal = controller.signal;
        let timer: number;
        let path = operation || order.payment_id;
        let delay = 2000;
        async function check() {
            try {
                const headers = orderHeaders(userId);
                if (!path && paymentKey) headers['Idempotency-Key'] = paymentKey;
                const data = await apiRequest<components['schemas']['PaymentOperation']>(
                    path ? '/v1/operations/' + path : '/v1/orders/' + order.id + '/payments',
                    { method: path ? 'GET' : 'POST', headers, signal },
                    h => { delay = Math.max(1, Number(h.get('Retry-After')) || 2) * 1000; },
                );
                if (signal.aborted) return;
                path = data.id;
                if (data.state === 'pending' || data.state === 'running') {
                    timer = window.setTimeout(check, delay);
                    return;
                }
                const updated = await getEditableOrder(userId, order.id);
                if (signal.aborted) return;
                sessionStorage.removeItem(storageKey);
                setPaymentKey(null);
                setOperation(null);
                if (data.state === 'succeeded') setNotice('Оплату підтверджено.');
                else setError(data.result?.reason === 'expired'
                    ? 'Час резерву минув. Кошти не списано.'
                    : 'Банк відхилив оплату. Кошти не списано.');
                onUpdate(updated.order);
            } catch (e) {
                if (signal.aborted) return;
                if (e instanceof ApiError && [409, 422].includes(e.problem.status)) {
                    sessionStorage.removeItem(storageKey);
                    setPaymentKey(null);
                    setOperation(null);
                    setError('Оплату вже розпочато або резерв завершено. Оновіть замовлення.');
                } else {
                    setOperation(path);
                    setPaused(true);
                    setError('Зв’язок перервано. Перевірте результат оплати.');
                }
            }
        }
        timer = window.setTimeout(check, path ? delay : 0);
        return () => {
            controller.abort();
            window.clearTimeout(timer);
        };
    }, [operation, order.id, order.status, order.payment_id, paymentKey, paused, paying, storageKey, userId, onUpdate]);

    function beginPayment() {
        setError('');
        setNotice('');
        if (paused) {
            setPaused(false);
            return;
        }
        const key = sessionStorage.getItem(storageKey) || crypto.randomUUID();
        sessionStorage.setItem(storageKey, key);
        setPaymentKey(key);
    }

    async function run(action: 'edit' | 'save' | 'cancel' | 'reload') {
        if (busy) return;
        setBusy(true);
        setNotice('');
        setError('');
        try {
            if (action === 'edit' || action === 'reload') {
                const current = await getEditableOrder(userId, order.id);
                onUpdate(current.order);
                setTag(current.tag);
                if (action === 'edit' && current.order.status === 'held') {
                    setDraft(current.order.delivery_address ?? '');
                    setPanel('edit');
                } else {
                    setPanel('view');
                    setNotice('Дані замовлення оновлено.');
                }
            } else if (action === 'save') {
                onUpdate(await updateAddress(userId, order.id, draft.trim(), tag));
                setPanel('view');
                setNotice('Адресу доставки збережено.');
            } else {
                onUpdate(await cancelOrder(userId, order.id));
                setPanel('view');
                setNotice('Замовлення скасовано. Резерв знято.');
            }
        } catch (e) {
            if (e instanceof ApiError && [409, 412].includes(e.problem.status)) {
                try {
                    const current = await getEditableOrder(userId, order.id);
                    onUpdate(current.order);
                    setTag(current.tag);
                    if (e.problem.status === 412 && current.order.status === 'held') {
                        setError('Адресу змінили в іншій вкладці. Порівняйте її з чернеткою і підтвердьте зміни ще раз.');
                    } else {
                        setPanel('view');
                        setError('Резерв уже неактивний. Оновіть дані замовлення.');
                    }
                } catch {
                    setTag('');
                    setError('Не вдалося отримати актуальну версію. Оновіть дані.');
                }
            } else if (e instanceof ApiError && e.problem.status === 422) {
                setError('Перевірте адресу доставки. Максимальна довжина становить 250 символів.');
            } else {
                setError('Не вдалося підтвердити дію. Оновіть дані замовлення.');
            }
        } finally {
            setBusy(false);
        }
    }

    function closePanel() {
        setPanel('view');
        setError('');
        setNotice('');
    }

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
                                    {label(item.product_id, item.title)}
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

                <section className={panel === 'view' ? 'delivery delivery-overview' : 'delivery'} aria-label="Доставка" aria-busy={busy}>
                    <div className="delivery-heading">
                        <MapPin size={18} aria-hidden="true"/>
                        Адреса доставки
                    </div>
                    <p className="delivery-value">
                        {order.delivery_address || 'Адресу ще не вказано'}
                    </p>
                    {order.status === 'held' && !paying && (
                        <fieldset disabled={busy} className="delivery-controls">
                            {panel === 'view' && (
                                <div className="delivery-buttons">
                                    <button type="button" onClick={() => void run('edit')}>
                                        {order.delivery_address ? 'Змінити адресу' : 'Додати адресу'}
                                    </button>
                                    <button type="button" className="delivery-danger"
                                        onClick={() => { setPanel('confirm'); setNotice(''); setError(''); }}>
                                        Скасувати замовлення
                                    </button>
                                </div>
                            )}
                            {panel === 'edit' && (
                                <form onSubmit={event => {
                                    event.preventDefault();
                                    if (draft.trim() && tag) void run('save');
                                }}>
                                    <label>
                                        <span>Нова адреса</span>
                                        <input value={draft} maxLength={250} required
                                            autoComplete="street-address"
                                            placeholder="Місто, вулиця, будинок, квартира"
                                            onChange={event => setDraft(event.target.value)}/>
                                    </label>
                                    <div className="delivery-buttons">
                                        <button type="submit" className="delivery-primary"
                                            disabled={!tag || !draft.trim() || draft.trim() === order.delivery_address}>
                                            Зберегти адресу
                                        </button>
                                        <button type="button" onClick={closePanel}>Назад</button>
                                    </div>
                                </form>
                            )}
                            {panel === 'confirm' && (
                                <>
                                    <p>Скасувати замовлення №{shortId}? Усі товари повернуться на склад.</p>
                                    <div className="delivery-buttons">
                                        <button type="button" onClick={closePanel}>Залишити замовлення</button>
                                        <button type="button" className="delivery-danger"
                                            onClick={() => void run('cancel')}>Так, скасувати</button>
                                    </div>
                                </>
                            )}
                        </fieldset>
                    )}
                    {busy && <p role="status">Оновлюємо замовлення…</p>}
                    {notice && <p role="status">{notice}</p>}
                    {error && (
                        <div role="alert">
                            {error}
                            <button type="button" disabled={busy} onClick={() => void run('reload')}>
                                Оновити дані
                            </button>
                        </div>
                    )}
                </section>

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

                    <div className="payment-summary">
                        <div className="order-final-price">
                            <span>Разом</span>
                            <strong>{formatPrice(order.total_minor)}</strong>
                        </div>
                        {order.status === 'held' && (
                            <>
                                <button type="button" className="store-pay-action" data-action="pay-order"
                                    disabled={busy || panel !== 'view' || (paying && !paused)}
                                    aria-live="polite"
                                    onClick={() => paused ? beginPayment() : paymentDialog.current?.showModal()}>
                                    {paying && !paused
                                        ? <LoaderCircle className="payment-progress" size={18} aria-hidden="true"/>
                                        : <CreditCard size={19} aria-hidden="true"/>}
                                    {paused ? 'Перевірити оплату' : paying ? 'Очікуємо відповідь банку…' : 'Оплатити'}
                                </button>
                                <dialog ref={paymentDialog} className="payment-dialog"
                                    aria-labelledby={`pay-title-${order.id}`}>
                                    <h3 id={`pay-title-${order.id}`}>Підтвердити оплату?</h3>
                                    <p>Замовлення №{shortId}</p>
                                    <strong>{formatPrice(order.total_minor)}</strong>
                                    <div className="payment-actions">
                                        <button type="button" className="payment-back"
                                            onClick={() => paymentDialog.current?.close()}>Назад</button>
                                        <button type="button" className="store-pay-action"
                                            disabled={busy || paying}
                                            onClick={() => {
                                                paymentDialog.current?.close();
                                                beginPayment();
                                            }}>Підтвердити</button>
                                    </div>
                                </dialog>
                            </>
                        )}
                    </div>

                </div>

            </div>

        </details>
    );
}