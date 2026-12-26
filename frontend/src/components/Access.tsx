import { useEffect, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { ArrowRight, Eye, EyeOff, LogOut, Star } from 'lucide-react';
import { ApiError, apiRequest, forgetSession, acceptSession, restoreSession } from '../api/client';
import type { AccountDto, AuthResultDto, StaffProductDto } from '../../../shared/dto';
import ProductImage from './ProductImage';
import '../styles/access.css';

function Brand() {
    return <div className="logo" aria-label="StarStore">
        <span className="logo-icon">
            <Star className="logo-main-star" size={36} fill="currentColor" />
            <Star className="logo-small-star" size={16} fill="currentColor" />
        </span>
        <span className="logo-text">star<span>store</span></span>
    </div>;
}

type DispatchItem = { id: string; total_minor: string; created_at: string };

function Dispatch() {
    const [orders, setOrders] = useState<DispatchItem[] | null>(null);
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState('');
    const [refresh, setRefresh] = useState(0);

    useEffect(() => {
        const controller = new AbortController();
        apiRequest<DispatchItem[]>('/v1/staff/dispatch', { signal: controller.signal })
            .then(rows => {
                if (!controller.signal.aborted) setOrders(rows);
            })
            .catch(() => {
                if (!controller.signal.aborted) setMessage('Не вдалося отримати замовлення.');
            });
        return () => controller.abort();
    }, [refresh]);

    async function send(id: string) {
        if (busy || !window.confirm('Підтвердити відправлення замовлення ' + id + '?')) return;
        setBusy(true);
        try {
            await apiRequest<void>('/v1/staff/orders/' + id + '/ship', { method: 'POST' });
            setOrders(list => list?.filter(order => order.id !== id) ?? null);
            setMessage('Відправлення підтверджено.');
        } catch {
            setMessage('Перевірте стан замовлення перед повторною спробою.');
        } finally {
            setRefresh(value => value + 1);
            setBusy(false);
        }
    }

    return <section className="dispatch" aria-label="Відправлення">
        <div className="staff-top">
            <h2>До відправлення</h2>
            <button className="access-link" disabled={busy} onClick={() => {
                setMessage('');
                setRefresh(value => value + 1);
            }}>Оновити</button>
        </div>
        {message && <p role="status">{message}</p>}
        {orders?.length === 0 && <p>Немає оплачених замовлень до відправлення.</p>}
        {orders && orders.length > 0 && <div className="stock-list">{orders.map(order =>
            <div className="stock-row" key={order.id}>
                <strong>№{order.id.slice(0, 8).toUpperCase()}</strong>
                <div>{(Number(order.total_minor) / 100).toLocaleString('uk-UA')} грн
                    <small>{new Date(order.created_at).toLocaleString('uk-UA')}</small>
                </div>
                <button disabled={busy} onClick={() => void send(order.id)}>Відправити</button>
            </div>
        )}</div>}
    </section>;
}

function Staff({ logout }: { logout: () => void }) {
    const [items, setItems] = useState<StaffProductDto[]>([]);
    const [pending, setPending] = useState('');
    const [error, setError] = useState('');
    const [version, setVersion] = useState(0);

    useEffect(() => {
        const controller = new AbortController();
        apiRequest<StaffProductDto[]>('/v1/staff/products', { signal: controller.signal })
            .then(setItems)
            .catch(() => {
                if (!controller.signal.aborted) setError('Не вдалося завантажити товари.');
            });
        return () => controller.abort();
    }, [version]);

    async function toggle(item: StaffProductDto) {
        if (pending) return;
        setPending(item.id);
        setError('');
        try {
            const action = item.on_sale ? 'close' : 'reopen';
            const updated = await apiRequest<StaffProductDto>(
                '/v1/products/' + item.id + '/' + action, { method: 'POST' },
            );
            setItems(list => list.map(row => row.id === updated.id ? updated : row));
        } catch {
            setError('Перевірте стан товару перед повторною зміною.');
        } finally {
            setPending('');
        }
    }

    return <main className="staff-view">
        <div className="staff-top">
            <Brand />
            <button className="access-link" onClick={logout}><LogOut size={17} /> Вийти</button>
        </div>
        <h1>Керування товарами</h1>
        <p>Покупці бачать лише товари у продажу.</p>
        {error && <div role="alert">{error} <button className="access-link" onClick={() => {
            setError('');
            setVersion(v => v + 1);
        }}>Оновити</button></div>}
        <div className="stock-list">
            {items.map(item => <div key={item.id} className="stock-row">
                <div className="stock-image"><ProductImage id={item.id} /></div>
                <div><strong>{item.title}</strong>
                    <small className={item.on_sale ? 'selling' : ''}>
                        {item.on_sale ? 'У продажу' : 'Приховано'}
                    </small>
                </div>
                <button disabled={!!pending} onClick={() => void toggle(item)}>
                    {pending === item.id ? 'Збереження…' :
                        item.on_sale ? 'Зняти з продажу' : 'Повернути у продаж'}
                </button>
            </div>)}
        </div>
        <Dispatch />
    </main>;
}

function AccessChecks() {
    const [id, setId] = useState('');
    const [result, setResult] = useState('');
    async function check(path: string) {
        try {
            await apiRequest(path);
            setResult('200 · Доступ дозволено');
        } catch (e) {
            setResult(e instanceof ApiError ? e.problem.status + ' · ' + e.problem.detail : 'Помилка мережі');
        }
    }
    return <details className="access-checks">
        <summary>Перевірка доступу</summary>
        <input aria-label="Номер замовлення" value={id} placeholder="UUID замовлення"
            onChange={e => setId(e.target.value.trim())} />
        <button className="access-link" disabled={!/^[a-f0-9-]{36}$/i.test(id)}
            onClick={() => void check('/v1/orders/' + id)}>Перевірити замовлення</button>
        <button className="access-link" onClick={() => void check('/v1/staff/products')}>
            Перевірити права менеджера
        </button>
        <output>{result}</output>
    </details>;
}

type Props = { children: (user: AccountDto, logout: () => void) => ReactNode };

export default function Access({ children }: Props) {
    const [user, setUser] = useState<AccountDto | null>(null);
    const [restoring, setRestoring] = useState(true);
    const [register, setRegister] = useState(false);
    const [visible, setVisible] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
        let active = true;
        function expire() {
            setUser(null);
            setError('Сеанс завершено. Увійдіть ще раз.');
        }
        window.addEventListener('starstore-expired', expire);
        void restoreSession().then(result => {
            if (active && result) setUser(result.user);
        }).catch(() => {
            if (active) setError('Не вдалося відновити сеанс. Оновіть сторінку.');
        }).finally(() => {
            if (active) setRestoring(false);
        });
        return () => {
            active = false;
            window.removeEventListener('starstore-expired', expire);
        };
    }, []);

    async function submit(e: FormEvent<HTMLFormElement>) {
        e.preventDefault();
        if (busy) return;
        const fields = new FormData(e.currentTarget);
        const options = {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: fields.get('email'), password: fields.get('password') }),
        };
        setBusy(true);
        setError('');
        try {
            if (register) {
                await apiRequest('/v1/auth/register', options);
                setRegister(false);
            }
            const result = await apiRequest<AuthResultDto>('/v1/auth/login', options);
            acceptSession(result);
            setVisible(false);
            setUser(result.user);
        } catch (reason) {
            const status = reason instanceof ApiError ? reason.problem.status : 0;
            setError(status === 401 ? 'Перевірте пошту та пароль.' :
                status === 409 ? 'Ця пошта вже зареєстрована. Спробуйте увійти.' :
                status === 422 ? 'Перевірте адресу пошти та довжину пароля.' :
                status === 429 ? 'Забагато спроб. Зачекайте одну хвилину.' :
                'Немає зв’язку із сервером. Спробуйте ще раз.');
        } finally {
            setBusy(false);
        }
    }

    async function logout() {
        if (busy) return;
        setBusy(true);
        try {
            await apiRequest<void>('/v1/auth/logout', { method: 'POST', signal: AbortSignal.timeout(6000) });
            forgetSession();
            setUser(null);
            setError('');
        } catch (reason) {
            if (!(reason instanceof ApiError && reason.problem.status === 401)) {
                window.alert('Сервер не підтвердив вихід. Перевірте з’єднання та повторіть спробу.');
            }
        } finally {
            setBusy(false);
        }
    }

    if (restoring) return <main className="access-view">
        <section className="access-panel" role="status">
            <Brand />
            <p>Відновлюємо сеанс…</p>
        </section>
    </main>;
    if (user?.role === 'manager') return <Staff logout={logout} />;
    if (user) return <>
        {children(user, logout)}
        {import.meta.env.DEV && new URLSearchParams(window.location.search).get('checks') === '1' &&
            <AccessChecks />}
    </>;

    return <main className="access-view">
        <section className="access-panel">
            <Brand />
            <h1>{register ? 'Створіть акаунт' : 'Вхід до магазину'}</h1>
            <p>{register ? 'Реєстрація покупця' : 'Увійдіть, щоб переглянути каталог і свої замовлення.'}</p>
            <form onSubmit={submit}>
                <label htmlFor="email">Електронна пошта</label>
                <input id="email" type="email" name="email" required autoComplete="username"
                    placeholder="name@example.com" maxLength={120} />
                <label htmlFor="password">Пароль</label>
                <div className="access-password">
                    <input id="password" type={visible ? 'text' : 'password'} name="password"
                        autoComplete={register ? 'new-password' : 'current-password'}
                        required minLength={12} maxLength={128} placeholder="Щонайменше 12 символів" />
                    <button type="button" onClick={() => setVisible(v => !v)}
                        aria-label={visible ? 'Приховати пароль' : 'Показати пароль'}>
                        {visible ? <EyeOff size={19} /> : <Eye size={19} />}
                    </button>
                </div>
                {error && <p role="alert">{error}</p>}
                <button className="access-submit" type="submit" disabled={busy}>
                    {busy ? 'Зачекайте…' : register ? 'Зареєструватися' : 'Увійти'}
                    <ArrowRight size={19} />
                </button>
            </form>
            <button className="access-link" disabled={busy} onClick={() => {
                setRegister(v => !v);
                setError('');
                setVisible(false);
            }}>{register ? 'Уже є акаунт? Увійти' : 'Створити акаунт покупця'}</button>
        </section>
    </main>;
}
