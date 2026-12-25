import { useEffect, useRef, useState } from 'react';
import { Bell, BellRing, CheckCheck, CreditCard, X } from 'lucide-react';
import { subscribe, type Notice } from '../api/live';
import '../styles/bell.css';

const dates = new Intl.DateTimeFormat('uk-UA', {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Kyiv',
});

const labels = { connecting: 'Підключення', live: 'На зв’язку', retry: 'Відновлюємо зв’язок' };

export default function NotificationBell({ userId }: { userId: string }) {
    const key = 'starstore.read.' + userId;
    const root = useRef<HTMLDivElement>(null);
    const toggle = useRef<HTMLButtonElement>(null);
    const [seen, setSeen] = useState(() => {
        try { return Number(localStorage.getItem(key)) || 0; } catch { return 0; }
    });
    const [open, setOpen] = useState(false);
    const [count, setCount] = useState(10);
    const [state, setState] = useState<keyof typeof labels>('connecting');
    const [items, setItems] = useState<Notice[]>([]);
    const unread = items.filter(item => item.position > seen).length;

    useEffect(() => subscribe(batch => {
        setItems(previous => [...batch.slice().reverse(), ...previous]);
    }, setState), []);

    useEffect(() => {
        function outside(event: PointerEvent) {
            if (!root.current?.contains(event.target as Node)) setOpen(false);
        }
        function escape(event: KeyboardEvent) {
            if (event.key === 'Escape' && open) {
                setOpen(false);
                toggle.current?.focus();
            }
        }
        function storage(event: StorageEvent) {
            if (event.key === key) setSeen(old => Math.max(old, Number(event.newValue) || 0));
        }
        document.addEventListener('pointerdown', outside);
        document.addEventListener('keydown', escape);
        window.addEventListener('storage', storage);
        return () => {
            document.removeEventListener('pointerdown', outside);
            document.removeEventListener('keydown', escape);
            window.removeEventListener('storage', storage);
        };
    }, [key, open]);

    function read() {
        const position = items[0]?.position ?? 0;
        setSeen(position);
        try { localStorage.setItem(key, String(position)); } catch { return; }
    }

    return <div className="notice-root" ref={root}>
        <button className="notice-toggle" ref={toggle} aria-expanded={open}
            aria-label={'Сповіщення, непрочитаних ' + unread} onClick={() => setOpen(!open)}>
            <Bell size={21} />
            {unread > 0 && <span>{unread > 99 ? '99+' : unread}</span>}
        </button>
        {open && <section className="notice-box" aria-label="Сповіщення">
            <div className="notice-top">
                <div>
                    <h2>Сповіщення</h2>
                    <small data-state={state} role="status">{labels[state]}</small>
                </div>
                <button aria-label="Закрити сповіщення" onClick={() => {
                    setOpen(false);
                    toggle.current?.focus();
                }}><X size={19} /></button>
            </div>
            <div className="notice-list" aria-live="polite">
                {!items.length && <div className="notice-empty">
                    <BellRing size={28} />
                    <strong>{state === 'live' ? 'Поки немає сповіщень' : labels[state]}</strong>
                    <p>Тут з’являться результати оплати замовлень.</p>
                </div>}
                {items.slice(0, count).map(item =>
                    <article key={item.id} className={item.position > seen ? 'fresh' : ''}>
                        <span><CreditCard size={18} /></span>
                        <div>
                            <strong>{item.message}</strong>
                            <time dateTime={item.created_at}>{dates.format(new Date(item.created_at))}</time>
                        </div>
                    </article>)}
                {count < items.length && <button className="notice-more" onClick={() => setCount(count + 10)}>
                    Показати ще
                </button>}
            </div>
            {unread > 0 && <button className="notice-read" onClick={read}>
                <CheckCheck size={17} /> Позначити всі як прочитані
            </button>}
        </section>}
    </div>;
}
