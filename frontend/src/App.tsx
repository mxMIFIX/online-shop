import {useEffect, useState} from 'react';
import Header from './components/Header';
import Access from './components/Access';
import type { AccountDto } from '../../shared/dto';
import {
    ArrowDownWideNarrow,
    ChevronDown, Search, X,
} from 'lucide-react';
import type {Page} from './components/Header';
import { groups, matches, model } from './utils/catalog';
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


async function fetchCatalog() {
    const products: ProductDto[] = [];
    let cursor: string | undefined;
    do {
        const page = await getProducts(12, cursor);
        products.push(...page.items);
        cursor = page.next_cursor ?? undefined;
    } while (cursor);
    return products;
}

function App() {
    return <Access>{(user, logout) =>
        <Store key={user.id} user={user} logout={logout} />
    }</Access>;
}

function Store({ user, logout }: { user: AccountDto; logout: () => void }) {
    const [currentPage, setCurrentPage] =
        useState<Page>('catalog');

    const userId = user.id;

    const [products, setProducts] =
        useState<ProductDto[]>([]);

    const [cart, setCart] =
        useState<CartItem[]>([]);

    const [selected, setSelected] = useState<Record<string, string>>({});
    const [query, setQuery] = useState('');
    const [group, setGroup] = useState(groups[0]);
    const [orderBy, setOrderBy] = useState('recent');
    const [onlyAvailable, setOnlyAvailable] = useState(false);
    const [limit, setLimit] = useState(9);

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

        fetchCatalog()
            .then(data => {

                if (!active) return;

                setProducts(data);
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
            const updatedProducts = await fetchCatalog();
            setProducts(updatedProducts);

            if (syncCart) {

                const inventory = new Map(updatedProducts.flatMap(p =>
                    [p, ...(p.variants ?? [])].map(item => [item.id, item] as const),
                ));
                setCart(previous =>
                    previous.flatMap(item => {

                        const product = inventory.get(item.product.id);

                        if (!product) return [];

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

                const remaining = (product: ProductDto) => {
                    const purchased = result.items.find(item => item.product_id === product.id);
                    return Math.max(0, product.stock - (purchased?.qty ?? 0));
                };
                setProducts(previous => previous.map(product => ({
                    ...product,
                    stock: remaining(product),
                    variants: product.variants?.map(variant => ({
                        ...variant, stock: remaining(variant),
                    })),
                })));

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
                            ? '409. Недостатньо товару або товар недоступний.\n' +
                            'Залишки оновлено. Перевірте кошик перед повторним оформленням.'
                            : '409. Товар недоступний.\n' +
                            'Не вдалося оновити залишки. Оновіть сторінку.',
                    );

                } else {

                    setError(
                        `${problem.status}. ` +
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

    function currentOption(product: ProductDto) {
        const options = [product, ...(product.variants ?? [])];
        const preferred = options.find(o => o.stock > 0 && model(o.id).shade === 4 &&
            model(o.id).size === model(product.id).size);
        return options.find(o => o.id === selected[product.id]) ??
            preferred ?? options.find(o => o.stock > 0) ?? product;
    }

    const catalog = products.filter(product =>
        matches(product, group, query) && (!onlyAvailable ||
            product.stock > 0 || product.variants?.some(option => option.stock > 0)),
    );
    if (orderBy === 'asc') catalog.sort((a, b) => currentOption(a).price_minor - currentOption(b).price_minor);
    if (orderBy === 'desc') catalog.sort((a, b) => currentOption(b).price_minor - currentOption(a).price_minor);
    if (orderBy === 'title') catalog.sort((a, b) => a.title.localeCompare(b.title));
    const quantities = new Map(cart.map(item => [item.product.id, item.qty] as const));

    function resetFilters() {
        setQuery('');
        setGroup(groups[0]);
        setOnlyAvailable(false);
        setLimit(9);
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
                user={user}
                onLogout={logout}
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
                                        <h1 className="page-title">Каталог</h1>
                                        <span className="catalog-count" aria-live="polite">{catalog.length}</span>
                                    </div>
                                    <label className="catalog-sort">
                                        <ArrowDownWideNarrow size={18} aria-hidden="true" />
                                        <select aria-label="Сортування" value={orderBy}
                                            onChange={event => setOrderBy(event.target.value)}>
                                            <option value="recent">Спочатку нові</option>
                                            <option value="asc">Від дешевих</option>
                                            <option value="desc">Від дорогих</option>
                                            <option value="title">За назвою</option>
                                        </select>
                                    </label>
                                </div>
                                <div className="catalog-tools">
                                    <div className="catalog-search">
                                        <Search size={19} aria-hidden="true" />
                                        <input value={query} placeholder="Пошук товарів" aria-label="Пошук товарів"
                                            onChange={event => { setQuery(event.target.value); setLimit(9); }} />
                                        {query && <button aria-label="Очистити пошук"
                                            onClick={() => { setQuery(''); setLimit(9); }}><X size={17} /></button>}
                                    </div>
                                    <label className="availability">
                                        <input type="checkbox" checked={onlyAvailable}
                                            onChange={event => { setOnlyAvailable(event.target.checked); setLimit(9); }} />
                                        В наявності
                                    </label>
                                </div>
                                <div className="catalog-groups" role="group" aria-label="Категорії">
                                    {groups.map(name => <button key={name} aria-pressed={group === name}
                                        onClick={() => { setGroup(name); setLimit(9); }}>{name}</button>)}
                                </div>
                                <div className="products">
                                    {catalog.slice(0, limit).map(product => {
                                        const current = currentOption(product);
                                        return <ProductCard key={product.id} product={product}
                                            selected={current.id}
                                            quantity={quantities.get(current.id) ?? 0}
                                            onSelect={id => setSelected(prev => ({ ...prev, [product.id]: id }))}
                                            onAdd={addToCart} disabled={checkoutLoading || loading} />;
                                    })}
                                </div>
                                {loading && <p className="catalog-loading">Завантаження товарів…</p>}
                                {!loading && !catalog.length && !error && (
                                    <div className="catalog-empty">
                                        <h3>{products.length ? 'Нічого не знайдено' : 'Товарів поки немає'}</h3>
                                        {products.length > 0 && <button onClick={resetFilters}>Скинути фільтри</button>}
                                    </div>
                                )}
                                {limit < catalog.length && (
                                    <button className="load-more" onClick={() => setLimit(n => n + 9)}
                                        disabled={loading || checkoutLoading}>
                                        Показати ще {Math.min(9, catalog.length - limit)}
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
