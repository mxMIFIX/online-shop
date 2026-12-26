import { API_URL, apiRequest, forgetSession } from './client';

export type Notice = {
    id: string;
    operation_id: string | null;
    message: string;
    created_at: string;
    position: number;
};

type Page = { items: Notice[]; has_more: boolean };
type Status = 'connecting' | 'live' | 'retry';

export function subscribe(onItems: (items: Notice[]) => void, status: (value: Status) => void) {
    let stopped = false;
    let cursor = 0;
    let delay = 1000;
    let retry = 0;
    let disconnect = () => {};

    function connect() {
        if (stopped) return;
        const abort = new AbortController();
        let socket: WebSocket | undefined;
        let closed = false;
        let syncing = false;
        let subscribed = false;
        let timer = 0;
        let check = 0;
        const buffer = new Map<number, Notice>();
        const history = '/v1/me/notifications';
        const get = <T>(url: string) => apiRequest<T>(url, {
            cache: 'no-store', signal: AbortSignal.any([abort.signal, AbortSignal.timeout(12000)]),
        });

        disconnect = () => {
            closed = true;
            abort.abort();
            window.clearTimeout(timer);
            window.clearInterval(check);
            socket?.close();
        };

        function reconnect() {
            if (closed || stopped) return;
            disconnect();
            status('retry');
            retry = window.setTimeout(connect, delay + Math.random() * 400);
            delay = Math.min(delay * 2, 15000);
        }

        function apply(items: Notice[]) {
            const batch: Notice[] = [];
            for (const item of items) {
                if (item.position <= cursor) continue;
                cursor = item.position;
                batch.push(item);
            }
            if (batch.length) onItems(batch);
        }

        async function sync() {
            if (closed || syncing || !subscribed) return;
            syncing = true;
            try {
                const { head } = await get<{ head: number }>(history + '/head');
                if (closed) return;
                while (cursor < head) {
                    const previous = cursor;
                    const page = await get<Page>(history + '?after=' + cursor + '&through=' + head);
                    if (closed) return;
                    apply(page.items);
                    if (!page.has_more) {
                        cursor = head;
                        break;
                    }
                    if (cursor <= previous) throw new Error('History stalled');
                }
                const pending = Array.from(buffer.values()).sort((a, b) => a.position - b.position);
                buffer.clear();
                for (const item of pending) {
                    if (item.position > cursor + 1) buffer.set(item.position, item);
                    else apply([item]);
                }
                delay = 1000;
                status('live');
                if (buffer.size) timer = window.setTimeout(() => void sync(), 250);
            } catch {
                reconnect();
            } finally {
                syncing = false;
            }
        }

        async function open() {
            const { ticket } = await apiRequest<{ ticket: string }>('/v1/ws-tickets', {
                method: 'POST', signal: AbortSignal.any([abort.signal, AbortSignal.timeout(10000)]),
            });
            if (closed) return;
            const url = new URL('/v1/ws', API_URL);
            url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
            url.searchParams.set('ticket', ticket);
            socket = new WebSocket(url);
            timer = window.setTimeout(reconnect, 12000);
            socket.onclose = event => {
                if (closed) return;
                if (event.code === 1008) {
                    disconnect();
                    forgetSession();
                    window.dispatchEvent(new Event('starstore-expired'));
                } else reconnect();
            };
            socket.onmessage = event => {
                if (closed) return;
                try {
                    const data = JSON.parse(event.data);
                    if (data.type === 'ready' && !subscribed) {
                        subscribed = true;
                        window.clearTimeout(timer);
                        check = window.setInterval(() => void sync(), 45000);
                        void sync();
                    } else if (data.type === 'notification') {
                        const item: Notice = data.item;
                        if (!Number.isSafeInteger(item.position) || item.position <= cursor) return;
                        if (subscribed && !syncing && item.position === cursor + 1) apply([item]);
                        else {
                            buffer.set(item.position, item);
                            void sync();
                        }
                    }
                } catch {
                    reconnect();
                }
            };
        }
        void open().catch(reconnect);
    }

    connect();
    return () => {
        stopped = true;
        window.clearTimeout(retry);
        disconnect();
    };
}
