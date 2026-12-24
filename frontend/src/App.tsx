import {useEffect, useState} from 'react';
import Header from './components/Header';
import { USERS } from './constants/users';
import {
    ArrowDownWideNarrow,
    ChevronDown,
} from 'lucide-react';
import type {Page} from './components/Header';
import {getProducts} from './api/products';
import {createOrder, clearPendingOrder, UnknownOrderResultError} from './api/orders';
import {ApiError} from './api/client';
import Notification from './components/Notification';
import ProductCard from './components/ProductCard';
import Cart from './components/Cart';
import OrderSuccess from './components/OrderSuccess';
import OrdersPage from './components/OrdersPage';
import type {CartItem} from './types/cart';

import type {
    ProductDto,
    OrderDto,
    CreateOrderDto,
} from '../../shared/dto';


function App() {
    const [currentPage, setCurrentPage] =
        useState<Page>('catalog');

    const [userId, setUserId] =
        useState(USERS[0].id);

    const [products, setProducts] =
        useState<ProductDto[]>([]);

    const [cart, setCart] =
        useState<CartItem[]>([]);

    const [nextCursor, setNextCursor] =
        useState<string | null>(null);

    const [order, setOrder] =
        useState<OrderDto | null>(null);

    const [unknownResult, setUnknownResult] = useState(false);
    const [error, setError] = useState('');

    const [loading, setLoading] = useState(true);

    const [checkoutLoading, setCheckoutLoading] =
        useState(false);

    function scrollToTop() {
        window.scrollTo({
            top: 0,
            behavior: 'smooth',
        });
    }

    useEffect(() => {
        scrollToTop();
    }, [currentPage]);

    useEffect(() => {
        if (error && currentPage === 'catalog') {
            scrollToTop();
        }
    }, [error, currentPage]);

    useEffect(() => {

        let active = true;

        getProducts()
            .then(data => {

                if (!active) return;

                setProducts(data.items);
                setNextCursor(data.next_cursor);
            })
            .catch(() => {

                if (active) {
                    setError('Не вдалося завантажити товари');
                }
            })
            .finally(() => {

                if (active) {
                    setLoading(false);
                }
            });

        return () => {
            active = false;
        };

    }, []);

    async function loadMore() {

        if (!nextCursor || loading) return;

        try {

            setLoading(true);
            setError('');

            const data = await getProducts(
                3,
                nextCursor,
            );

            setProducts(previous => [
                ...previous,
                ...data.items,
            ]);

            setNextCursor(data.next_cursor);

        } catch {

            setError('Помилка завантаження товарів');

        } finally {

            setLoading(false);
        }
    }

    function changeUser(id: string) {

        if (id === userId || checkoutLoading) {
            return;
        }

        setUserId(id);
        setUnknownResult(false);
        setCart([]);
        setOrder(null);
        setError('');
        setCurrentPage('catalog');
    }

    function addToCart(product: ProductDto) {

        if (product.stock <= 0) return;

        setCart(previous => {

            const existing = previous.find(
                item => item.product.id === product.id,
            );

            if (existing) {

                return previous.map(item =>

                    item.product.id === product.id

                        ? {
                            ...item,

                            qty: Math.min(
                                item.qty + 1,
                                product.stock,
                                100,
                            ),
                        }

                        : item,
                );
            }

            if (previous.length >= 50) {
                return previous;
            }

            return [
                ...previous,
                {
                    product,
                    qty: 1,
                },
            ];
        });
    }

    function changeQuantity(id: string, qty: number) {

        setCart(previous =>

            previous.map(item =>

                item.product.id === id

                    ? {
                        ...item,
                        qty: Math.max(
                            1,
                            Math.min(
                                qty,
                                item.product.stock,
                                100,
                            ),
                        ),
                    }

                    : item,
            ),
        );
    }

    function removeFromCart(id: string) {

        setCart(previous =>
            previous.filter(
                item => item.product.id !== id,
            ),
        );
    }

    async function refreshProducts(
        syncCart = false,
    ): Promise<boolean> {

        try {
            const updatedProducts: ProductDto[] = [];

            const targetCount = Math.max(
                products.length,
                3,
            );

            let cursor: string | undefined;

            do {
                const remaining =
                    targetCount - updatedProducts.length;

                const result = await getProducts(
                    Math.min(remaining, 50),
                    cursor,
                );

                updatedProducts.push(...result.items);

                cursor = result.next_cursor ?? undefined;

            } while (
                cursor &&
                updatedProducts.length < targetCount
                );

            setProducts(updatedProducts);

            setNextCursor(cursor ?? null);

            if (syncCart) {

                setCart(previous =>
                    previous.flatMap(item => {

                        const product = updatedProducts.find(
                            product =>
                                product.id === item.product.id,
                        );

                        if (!product) {
                            return [item];
                        }

                        if (product.stock <= 0) {
                            return [];
                        }

                        return [{
                            product,
                            qty: Math.min(
                                item.qty,
                                product.stock,
                            ),
                        }];
                    }),
                );
            }

            return true;

        } catch {

            return false;
        }
    }
    async function returnToCatalog() {
        setOrder(null);
        setCurrentPage('catalog');

        if (loading || checkoutLoading) return;

        setLoading(true);

        try {
            const refreshed = await refreshProducts(true);

            if (!refreshed) {
                setError('Не вдалося оновити залишки товарів.');
            }
        } finally {
            setLoading(false);
        }
    }
    async function checkout() {

        if (
            cart.length === 0 ||
            checkoutLoading ||
            loading
        ) {
            return;
        }

        setCheckoutLoading(true);
        setUnknownResult(false);
        setError('');
        setOrder(null);

        try {

            const body: CreateOrderDto = {

                items: cart.map(item => ({
                    product_id: item.product.id,
                    qty: item.qty,
                })),
            };

            const result = await createOrder(
                userId,
                body,
            );

            setOrder(result);
            setCart([]);
            setCurrentPage('success');

            const refreshed = await refreshProducts();

            if (!refreshed) {

                setProducts(previous =>
                    previous.map(product => {

                        const purchased = result.items.find(
                            item =>
                                item.product_id === product.id,
                        );

                        if (!purchased) {
                            return product;
                        }

                        return {
                            ...product,
                            stock: Math.max(
                                0,
                                product.stock - purchased.qty,
                            ),
                        };
                    }),
                );

                setError(
                    'Замовлення створено, але не вдалося ' +
                    'оновити залишки товарів. Оновіть сторінку.',
                );
            }

        } catch (error) {

            if (error instanceof UnknownOrderResultError) {
                setUnknownResult(true);
                setError(error.message);
            } else if (error instanceof ApiError) {

                const problem = error.problem;

                if (problem.status === 409) {

                    const refreshed =
                        await refreshProducts(true);

                    setError(
                        refreshed
                            ? '409 — Недостатньо товару або товар недоступний.\n' +
                            'Залишки оновлено. Перевірте кошик перед повторним оформленням.'
                            : '409 — Товар недоступний.\n' +
                            'Не вдалося оновити залишки. Оновіть сторінку.',
                    );

                } else {

                    setError(
                        `${problem.status} — ` +
                        `${problem.title}: ` +
                        problem.detail,
                    );
                }

            } else {

                setError(
                    'Не вдалося отримати підтвердження замовлення. ' +
                    'Перевірте історію замовлень перед повторною спробою.',
                );
            }

            setCurrentPage('catalog');

        } finally {

            setCheckoutLoading(false);
        }
    }

    return (
        <>
            <Header
                currentPage={currentPage}
                onPageChange={page => {
                    if (page === 'catalog' && currentPage !== 'catalog') {
                        void returnToCatalog();
                        return;
                    }

                    setCurrentPage(page);
                }}
                userId={userId}
                onUserChange={changeUser}
                disabled={checkoutLoading}
            />

            <main className="container page-content">
                {currentPage === 'success' && order && (

                    <OrderSuccess
                        order={order}
                        userId={userId}
                        onCatalog={returnToCatalog}
                        onOrders={() => {
                            setOrder(null);
                            setCurrentPage('orders');
                        }}
                    />

                )}
                {currentPage === 'orders' && (
                    <OrdersPage
                        key={userId}
                        userId={userId}
                        onCatalog={returnToCatalog}
                    />
                )}

                {currentPage === 'catalog' && (
                    <>

                        {error && (

                            <Notification
                                type="error"
                                title="Виникла помилка"
                                message={error}
                                onClose={() => setError('')}
                            />

                        )}

                        {unknownResult && (
                            <div className="unknown-order-actions">
                                <button type="button" onClick={() => setCurrentPage('orders')}>
                                    Перевірити замовлення
                                </button>
                                <button type="button" onClick={() => {
                                    if (!window.confirm('Історію перевірено? Новий запит може створити ще одне замовлення.')) return;
                                    clearPendingOrder(userId);
                                    setUnknownResult(false);
                                    setError('');
                                }}>
                                    Почати нове замовлення
                                </button>
                            </div>
                        )}

                        <div className="shop-layout">

                            <section className="catalog">

                                <div className="catalog-header">

                                    <div className="catalog-title-group">

                                        <h1 className="page-title">
                                            Каталог
                                        </h1>

                                        <span className="catalog-count">
                Показано: {products.length}
            </span>

                                    </div>

                                    <div className="catalog-sort">

                                        <ArrowDownWideNarrow
                                            size={19}
                                            strokeWidth={1.8}
                                        />

                                        Спочатку нові

                                    </div>

                                </div>

                                <div className="products">

                                    {products.map(product => (

                                        <ProductCard
                                            key={product.id}
                                            product={product}
                                            onAdd={addToCart}
                                            disabled={checkoutLoading}
                                        />

                                    ))}

                                </div>

                                {loading && (

                                    <p className="catalog-loading">
                                        Завантаження товарів...
                                    </p>

                                )}

                                {!loading && products.length === 0 && !error && (

                                    <p className="catalog-loading">
                                        Товарів поки немає
                                    </p>

                                )}

                                {nextCursor && (

                                    <button
                                        className="load-more"
                                        onClick={loadMore}
                                        disabled={loading || checkoutLoading}
                                    >

                                        Показати ще

                                        <ChevronDown size={18}/>

                                    </button>

                                )}

                            </section>

                            <Cart
                                items={cart}
                                onChangeQty={changeQuantity}
                                onRemove={removeFromCart}
                                onCheckout={checkout}
                                loading={checkoutLoading || loading}
                            />

                        </div>
                    </>
                )}

            </main>
        </>
    );
}

export default App;