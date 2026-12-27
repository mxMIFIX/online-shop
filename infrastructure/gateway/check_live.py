import hashlib
import sys
from confluent_kafka import Producer
import asyncio
import json
import time
import urllib.request
from collections import Counter
from uuid import uuid4

from websockets.asyncio.client import connect
from websockets.exceptions import InvalidStatus
from gateway import connect as database

ORIGIN = "http://localhost:5173"
sockets = []
users = []
product = uuid4()


async def api(path, token=None, data=None, code=200, key=False):
    headers = {"Origin": ORIGIN, "Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    if key:
        headers["Idempotency-Key"] = str(uuid4())
    body = None if data is None else json.dumps(data).encode()
    request = urllib.request.Request("http://nginx/v1/" + path, body, headers)

    def call():
        with urllib.request.urlopen(request, timeout=12) as response:
            assert response.status == code, (path, response.status)
            return json.loads(response.read() or b"{}")

    return await asyncio.to_thread(call)


async def account():
    body = {"email": str(uuid4()) + "@example.com", "password": str(uuid4())}
    user = await api("auth/register", data=body, code=201)
    users.append(user["id"])
    return body


async def login(body):
    return (await api("auth/login", data=body))["access_token"]


async def ticket(token):
    return (await api("ws-tickets", token, {}, 201))["ticket"]


async def dial(value, origin=ORIGIN):
    ws = await connect("ws://nginx/v1/ws?ticket=" + value, origin=origin,
                       proxy=None, ping_interval=None, open_timeout=8, close_timeout=2)
    sockets.append(ws)
    msg = json.loads(await asyncio.wait_for(ws.recv(), 6))
    assert msg["type"] == "ready"
    ws.gateway = msg["gateway"]
    return ws


async def reject(value, origin, code):
    try:
        await dial(value, origin)
    except InvalidStatus as error:
        assert error.response.status_code == code, error.response.status_code
        return
    raise AssertionError("Handshake accepted")


async def heartbeat(token):
    ws = await dial(await ticket(token))
    assert json.loads(await asyncio.wait_for(ws.recv(), 10))["type"] == "heartbeat"
    start = time.monotonic()
    ws.transport.pause_reading()
    try:
        await asyncio.sleep(23)
    finally:
        ws.transport.resume_reading()
    await asyncio.wait_for(ws.wait_closed(), 5)
    assert ws.close_code == 1011 and "keepalive" in ws.close_reason, (ws.close_code, ws.close_reason)
    print("PASS missing pong", ws.close_code, ws.close_reason, round(time.monotonic() - start, 1))


async def payment(token):
    order = await api("orders", token, {"items": [{"product_id": str(product), "qty": 1}]}, 201, True)
    operation = await api("orders/" + order["id"] + "/payments", token, {}, 202, True)
    return operation["id"]


async def receive(ws, operation):
    async with asyncio.timeout(100):
        while True:
            msg = json.loads(await ws.recv())
            if msg["type"] == "notification" and msg["item"]["operation_id"] == operation:
                return msg["item"]


async def delivery(owner, second, other, db):
    value = await ticket(owner)
    await reject(value, "http://localhost:5174", 403)
    first = await dial(value)
    await reject(value, ORIGIN, 401)
    expired = await ticket(owner)
    await db.execute("UPDATE ws_tickets SET expires_at=now()-interval '1 second' WHERE ticket_hash=%s",
                     (hashlib.sha256(expired.encode()).hexdigest(),))
    await reject(expired, ORIGIN, 401)
    print("PASS origin, single use, expiry")
    pair = [first]
    while len({w.gateway for w in pair}) < 2 and len(pair) < 12:
        pair.append(await dial(await ticket(owner)))
    assert len({w.gateway for w in pair}) == 2, "Close other StarStore tabs and retry"
    independent = await dial(await ticket(second))
    foreign = await dial(await ticket(other))
    op = await payment(owner)
    results = await asyncio.gather(*(receive(w, op) for w in [*pair, independent]))
    assert len({item["id"] for item in results}) == 1
    boundary = await api("me/notifications/head", owner)
    assert boundary["head"] == boundary["position"]
    head = boundary["head"]
    history = await api("me/notifications?after=0&through=" + str(head), owner)
    merged = {item["id"]: item for item in history["items"] + results}
    assert len(merged) == 1 and len(history["items"]) == 1 and head == results[0]["position"]
    assert not (await api("me/notifications?after=0", other))["items"]
    try:
        async with asyncio.timeout(1):
            while json.loads(await foreign.recv())["type"] == "heartbeat":
                pass
    except TimeoutError:
        pass
    else:
        raise AssertionError("Foreign notification")
    print("PASS payment between ready and head", [w.gateway for w in pair], "unique", len(merged))
    await api("auth/logout", owner, {}, 204)
    for ws in pair:
        await asyncio.wait_for(ws.wait_closed(), 8)
        assert ws.close_code == 1008
    await asyncio.wait_for(await independent.ping(), 4)
    print("PASS 1008 only for revoked session")
    await foreign.close()
    await independent.close()
    op = await payment(second)
    async with asyncio.timeout(100):
        while (await api("me/notifications/head", second))["head"] == head:
            await asyncio.sleep(1)
    resumed = await dial(await ticket(second))
    through = (await api("me/notifications/head", second))["head"]
    missed = await api(f"me/notifications?after={head}&through={through}", second)
    assert [item["operation_id"] for item in missed["items"]] == [op]
    print("PASS reconnect from", head, "through", through)
    await resumed.close()


async def balance(token):
    group = [await dial(await ticket(token)) for _ in range(20)]
    before = Counter(ws.gateway for ws in group)
    print("Before", dict(before))
    assert len(before) == 2
    print("RESTART_GATEWAY_A", flush=True)
    lost = [ws for ws in group if ws.gateway == "gateway-a"]
    kept = [ws for ws in group if ws.gateway == "gateway-b"]
    async with asyncio.timeout(90):
        await asyncio.gather(*(ws.wait_closed() for ws in lost))
        while True:
            try:
                def health():
                    with urllib.request.urlopen("http://gateway-a:8080/health", timeout=2) as response:
                        return response.status == 200
                if await asyncio.to_thread(health):
                    break
            except OSError:
                pass
            await asyncio.sleep(1)
    await asyncio.sleep(4)
    assert all(ws.close_code is None for ws in kept)
    after = kept + [await dial(await ticket(token)) for _ in lost]
    counts = Counter(ws.gateway for ws in after)
    print("After", dict(counts), "survived", len(kept), "reconnected", len(lost))
    assert len(counts) == 2 and sum(counts.values()) == 20
    await asyncio.gather(*(ws.close() for ws in after))


async def upgrade(token, db):
    group = []
    for _ in range(16):
        ws = await dial(await ticket(token))
        group.append(ws)
        if {item.gateway for item in group} == {"gateway-a", "gateway-b"}:
            break
    first = next(item for item in group if item.gateway == "gateway-a")
    other = next(item for item in group if item.gateway == "gateway-b")
    operation = await payment(token)
    result = await db.execute("""
        SELECT id,order_id,entity_version,traceparent,created_at,published_at
        FROM outbox_events WHERE operation_id=%s AND event_type='payment.requested'
    """, (operation,))
    event_id, order_id, version, trace, created, published = await result.fetchone()
    assert published is None, "Publisher must be stopped for the legacy fixture"
    event = {
        "specversion": "1.0", "id": str(event_id), "type": "payment.requested",
        "source": "/starstore/orders", "subject": str(order_id),
        "datacontenttype": "application/json", "time": created.isoformat(),
        "traceparent": trace,
        "data": {"order_id": str(order_id), "version": version, "operation_id": operation},
    }
    producer = Producer({"bootstrap.servers": "broker:9092", "message.timeout.ms": 15000})
    ack = []
    producer.produce("domain-events", key=str(order_id), value=json.dumps(event),
                     headers={"traceparent": trace, "content-type": "application/cloudevents+json"},
                     on_delivery=lambda error, message: ack.append(error))
    assert await asyncio.to_thread(producer.flush, 20) == 0 and ack == [None]
    async with asyncio.timeout(100):
        while True:
            response = await db.execute("""
                SELECT p.state FROM processed_messages m JOIN payment_operations p ON p.id=%s
                JOIN notifications n ON n.operation_id=p.id
                WHERE m.handler='payment-acquirer' AND m.event_id=%s
            """, (operation, event_id))
            row = await response.fetchone()
            if row:
                assert row[0] in ("succeeded", "failed")
                break
            await asyncio.sleep(0.5)
    print("PASS previous payment.requested", event_id, row[0], flush=True)
    print("START_PUBLISHER", flush=True)
    items = await asyncio.gather(receive(first, operation), receive(other, operation))
    assert items[0]["id"] == items[1]["id"]
    position = items[0]["position"]
    print("UPGRADE_GATEWAY_A", flush=True)
    await asyncio.wait_for(first.wait_closed(), 35)
    assert first.close_code == 1012, first.close_code
    await asyncio.wait_for(await other.ping(), 5)
    next_op = await payment(token)
    delivered = await receive(other, next_op)
    async with asyncio.timeout(45):
        while True:
            try:
                resumed = await dial(await ticket(token))
                break
            except InvalidStatus as error:
                if error.response.status_code not in (502, 503, 504):
                    raise
            except (OSError, TimeoutError):
                pass
            await asyncio.sleep(0.5)
    head = (await api("me/notifications/head", token))["head"]
    history = await api(f"me/notifications?after={position}&through={head}", token)
    assert [item["id"] for item in history["items"]] == [delivered["id"]]
    print("PASS 1012, surviving gateway and history", position, head, resumed.gateway, flush=True)


async def main():
    async with await database() as db:
        try:
            body = await account()
            owner, second, other = await login(body), await login(body), await login(await account())
            await db.execute("INSERT INTO products(id,title,price_minor) VALUES(%s,'Live test',45000)", (product,))
            await db.execute("INSERT INTO stock(product_id,qty) VALUES(%s,2)", (product,))
            if "--upgrade" in sys.argv:
                await upgrade(owner, db)
                return
            await delivery(owner, second, other, db)
            await heartbeat(second)
            await balance(second)
            print("PASS WebSocket")
        finally:
            await asyncio.gather(*(ws.close() for ws in sockets), return_exceptions=True)
            async with db.transaction():
                pending = await db.execute("SELECT id FROM shop_orders WHERE user_id=ANY(%s::uuid[]) AND payment_id IS NOT NULL FOR UPDATE", (users,))
                if await pending.fetchone():
                    print("Unfinished test orders retained", users)
                else:
                    await db.execute("DELETE FROM shop_orders WHERE user_id=ANY(%s::uuid[])", (users,))
                    await db.execute("DELETE FROM users WHERE id=ANY(%s::uuid[])", (users,))
                    await db.execute("DELETE FROM stock WHERE product_id=%s", (product,))
                    await db.execute("DELETE FROM products WHERE id=%s", (product,))


asyncio.run(main())
