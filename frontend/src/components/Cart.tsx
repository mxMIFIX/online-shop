import { label } from '../utils/catalog';
import {
    ShoppingBag,
    Star,
    Plus,
    Minus,
    X,
    ArrowRight,
    LoaderCircle,
} from 'lucide-react';

import ProductImage from './ProductImage';

import type { CartItem } from '../types/cart';

import '../styles/cart.css';

interface CartProps {
    items: CartItem[];
    onChangeQty: (id: string, qty: number) => void;
    onRemove: (id: string) => void;
    onCheckout: () => void;
    loading: boolean;
}

const formatPrice = (price: number) =>
    new Intl.NumberFormat('uk-UA', {
        style: 'currency',
        currency: 'UAH',
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
    }).format(price / 100);

export default function Cart({
                                 items,
                                 onChangeQty,
                                 onRemove,
                                 onCheckout,
                                 loading,
                             }: CartProps) {

    const total = items.reduce(
        (sum, item) =>
            sum + item.product.price_minor * item.qty,
        0,
    );

    const totalQuantity = items.reduce(
        (sum, item) => sum + item.qty,
        0,
    );

    return (
        <aside className="cart" id="cart">

            <div className="cart-header">

                <h2>Кошик</h2>

                {totalQuantity > 0 && (
                    <span className="cart-counter">
                        {totalQuantity}
                    </span>
                )}

            </div>

            {items.length === 0 ? (

                <div className="empty-cart">

                    <div className="empty-cart-icon">

                        <ShoppingBag
                            size={50}
                            strokeWidth={1.4}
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

                    <h3>Кошик порожній</h3>

                    <p>
                        Додайте товари з каталогу,
                        щоб оформити замовлення.
                    </p>

                </div>

            ) : (

                <>

                    <div className="cart-items">

                        {items.map(item => (

                            <div
                                className="cart-item"
                                key={item.product.id}
                            >

                                <div className="cart-image">

                                    <ProductImage
                                        id={item.product.id}
                                    />

                                </div>

                                <div className="cart-item-info">

                                    <div className="cart-item-header">

                                        <h3>
                                            {label(item.product.id, item.product.title)}
                                        </h3>

                                        <button
                                            className="remove-item"
                                            disabled={loading}
                                            onClick={() =>
                                                onRemove(
                                                    item.product.id,
                                                )
                                            }
                                            aria-label={`Видалити ${label(item.product.id, item.product.title)}`}
                                        >
                                            <X size={17} />
                                        </button>

                                    </div>

                                    <div className="cart-item-bottom">

                                        <div className="quantity-controls">

                                            <button
                                                disabled={
                                                    loading ||
                                                    item.qty <= 1
                                                }
                                                onClick={() =>
                                                    onChangeQty(
                                                        item.product.id,
                                                        item.qty - 1,
                                                    )
                                                }
                                                aria-label="Зменшити кількість"
                                            >
                                                <Minus size={15} />
                                            </button>

                                            <span>
                                                {item.qty}
                                            </span>

                                            <button
                                                disabled={
                                                    loading ||
                                                    item.qty >= Math.min(
                                                        item.product.stock,
                                                        100,
                                                    )
                                                }
                                                onClick={() =>
                                                    onChangeQty(
                                                        item.product.id,
                                                        item.qty + 1,
                                                    )
                                                }
                                                aria-label="Збільшити кількість"
                                            >
                                                <Plus size={15} />
                                            </button>

                                        </div>

                                        <span className="cart-item-price">

                                            {formatPrice(
                                                item.product.price_minor
                                                * item.qty,
                                            )}

                                        </span>

                                    </div>

                                </div>

                            </div>

                        ))}

                    </div>

                    <div className="cart-summary">

                        <div className="cart-total">

                            <span>Разом</span>

                            <strong>
                                {formatPrice(total)}
                            </strong>

                        </div>

                        <button
                            className="checkout-button"
                            disabled={loading}
                            onClick={onCheckout}
                        >

                            {loading ? (

                                <>
                                    <LoaderCircle
                                        className="spinner"
                                        size={20}
                                    />

                                    Оформлення...
                                </>

                            ) : (

                                <>
                                    Оформити замовлення

                                    <ArrowRight size={20} />
                                </>

                            )}

                        </button>

                    </div>

                </>

            )}

        </aside>
    );
}