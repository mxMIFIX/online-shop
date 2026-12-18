import {useEffect, useState} from 'react';
import Header, {USERS} from './components/Header';
import {
    ArrowDownWideNarrow,
    ChevronDown,
} from 'lucide-react';
import type {Page} from './components/Header';
import {getProducts} from './api/products';
import {createOrder} from './api/orders';
import {ApiError} from './api/client';
import Notification from './components/Notification';
import ProductCard from './components/ProductCard';
import Cart from './components/Cart';
import OrderSuccess from './components/OrderSuccess';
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

    const [error, setError] = useState('');

    const [loading, setLoading] = useState(true);

    const [checkoutLoading, setCheckoutLoading] =
        useState(false);
    useEffect(() => {

        window.scrollTo({
            top: 0,
            behavior: 'smooth',
        });

    }, [currentPage]);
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

    async function checkout() {

        if (cart.length === 0 || checkoutLoading) {
            return;
        }

        setCheckoutLoading(true);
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

        } catch (error) {

            if (error instanceof ApiError) {

                setError(
                    `${error.problem.status} — ` +
                    `${error.problem.title}: ` +
                    error.problem.detail,
                );

            } else {

                setError('Помилка з’єднання із сервером');
            }

        } finally {

            setCheckoutLoading(false);
        }
    }

    return (
        <>
            <Header
                currentPage={currentPage}
                onPageChange={setCurrentPage}
                userId={userId}
                onUserChange={changeUser}
                disabled={checkoutLoading}
            />

            <main className="container page-content">
                {currentPage === 'success' && order && (

                    <OrderSuccess
                        order={order}

                        onCatalog={() => {
                            setOrder(null);
                            setCurrentPage('catalog');
                        }}

                        onOrders={() => {
                            setOrder(null);
                            setCurrentPage('orders');
                        }}
                    />

                )}
                {currentPage === 'orders' && (
                    <h1 className="page-title">
                        Мої замовлення
                    </h1>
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

                                        <ChevronDown size={18} />

                                    </button>

                                )}

                            </section>

                            <Cart
                                items={cart}
                                onChangeQty={changeQuantity}
                                onRemove={removeFromCart}
                                onCheckout={checkout}
                                loading={checkoutLoading}
                            />

                        </div>
                    </>
                )}

            </main>
        </>
    );
}

export default App;