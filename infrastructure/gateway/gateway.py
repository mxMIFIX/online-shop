import asyncio
import hashlib
import json
import os
import re
import signal
from http import HTTPStatus
from uuid import UUID

import psycopg
from confluent_kafka import Consumer
from websockets.asyncio.server import serve
from websockets.exceptions import ConnectionClosed

NAME = os.environ["GATEWAY_ID"]
ORIGINS = {"http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:8081", "http://127.0.0.1:8081"}
clients = {}
ready = asyncio.Event()
stopping = asyncio.Event()


async def connect():
    return await psycopg.AsyncConnection.connect(
        host=os.environ["DB_HOST"], port=int(os.environ["DB_PORT"]),
        user=os.environ["DB_USER"], password=os.environ["DB_PASSWORD"],
        dbname=os.environ["DB_NAME"], autocommit=True, connect_timeout=5,
        options="-c statement_timeout=5000",
    )


async def redeem(ticket):
    digest = hashlib.sha256(ticket.encode()).hexdigest()
    async with await connect() as db:
        result = await db.execute("""
            DELETE FROM ws_tickets t USING web_sessions s
            WHERE t.session_id=s.id AND t.ticket_hash=%s
              AND t.expires_at>clock_timestamp() AND s.expires_at>clock_timestamp()
            RETURNING s.user_id::text, s.id::text
        """, (digest,))
        return await result.fetchone()


async def handshake(ws, request):
    if stopping.is_set():
        return ws.respond(HTTPStatus.SERVICE_UNAVAILABLE, "Draining")
    if request.path in ("/health", "/ready"):
        return ws.respond(HTTPStatus.OK if ready.is_set() else HTTPStatus.SERVICE_UNAVAILABLE, NAME)
    origins = request.headers.get_all("Origin")
    if len(origins) != 1 or origins[0] not in ORIGINS:
        return ws.respond(HTTPStatus.FORBIDDEN, "Origin denied")
    if not ready.is_set():
        return ws.respond(HTTPStatus.SERVICE_UNAVAILABLE, "Starting")
    match = re.fullmatch(r"/v1/ws\?ticket=([0-9a-f]{64})", request.path)
    identity = await redeem(match[1]) if match else None
    if stopping.is_set():
        return ws.respond(HTTPStatus.SERVICE_UNAVAILABLE, "Draining")
    if not identity:
        return ws.respond(HTTPStatus.UNAUTHORIZED, "Invalid ticket")
    ws.identity = identity


async def valid(ids):
    async with await connect() as db:
        result = await db.execute("""
            SELECT id::text FROM web_sessions WHERE id=ANY(%s::uuid[]) AND expires_at>now()
        """, (list(ids),))
        return {row[0] for row in await result.fetchall()}


async def handle(ws):
    if stopping.is_set():
        await ws.close(1012, "Service restart")
        return
    _, sid = ws.identity
    clients[ws] = ws.identity
    try:
        if sid not in await valid([sid]):
            await ws.close(1008, "Session ended")
            return
        await ws.send(json.dumps({"type": "ready", "gateway": NAME}))
        while not stopping.is_set():
            try:
                await asyncio.wait_for(ws.wait_closed(), timeout=8)
                break
            except TimeoutError:
                if not stopping.is_set():
                    await deliver(ws, '{"type":"heartbeat"}')
        await ws.wait_closed()
    except ConnectionClosed:
        pass
    finally:
        clients.pop(ws, None)


async def revoke(ids):
    await asyncio.gather(*(ws.close(1008, "Session ended")
                           for ws, (_, sid) in list(clients.items()) if sid in ids))


async def monitor():
    while True:
        await asyncio.sleep(5)
        ids = {sid for _, sid in clients.values()}
        if ids:
            await revoke(ids - await valid(ids))


async def listen(db):
    async for event in db.notifies():
        await revoke({event.payload})
    raise RuntimeError("Logout listener stopped")


async def deliver(ws, payload):
    try:
        await asyncio.wait_for(ws.send(payload), 3)
    except TimeoutError:
        await ws.close(1013, "Try again")
    except ConnectionClosed:
        pass


async def fanout(db, message):
    try:
        key = UUID(json.loads(message.value())["id"])
    except (ValueError, TypeError, KeyError, AttributeError):
        print("Invalid notification")
        return
    result = await db.execute("""
        SELECT n.user_id::text, n.id::text, n.position, n.operation_id::text,
               n.message, n.created_at FROM notifications n WHERE n.id=%s
    """, (key,))
    row = await result.fetchone()
    if not row:
        return
    uid, nid, pos, operation, text, created = row
    targets = [(ws, sid) for ws, (owner, sid) in clients.items() if owner == uid]
    if not targets:
        return
    active = await valid({sid for _, sid in targets})
    payload = json.dumps({"type": "notification", "item": {
        "id": nid, "position": pos, "operation_id": operation,
        "message": text, "created_at": created.isoformat(),
    }})
    await asyncio.gather(*(deliver(ws, payload) for ws, sid in targets if sid in active))


async def consume():
    consumer = Consumer({"bootstrap.servers": "broker:9092", "group.id": "live-" + NAME,
                         "enable.auto.commit": False, "auto.offset.reset": "earliest"})
    try:
        consumer.subscribe(["notifications"])
        async with await connect() as db:
            while not stopping.is_set():
                message = await asyncio.to_thread(consumer.poll, 0.3)
                if stopping.is_set():
                    break
                if consumer.assignment():
                    ready.set()
                if message is None:
                    continue
                if message.error():
                    raise RuntimeError(str(message.error()))
                await fanout(db, message)
                await asyncio.to_thread(consumer.commit, message=message, asynchronous=False)
    finally:
        ready.clear()
        await asyncio.to_thread(consumer.close)


async def drain():
    await stopping.wait()
    ready.clear()
    connections = list(clients)
    print(json.dumps({"event": "drain.started", "gateway": NAME, "count": len(connections)}))
    for i in range(0, len(connections), 4):
        await asyncio.gather(*(ws.close(1012, "Service restart") for ws in connections[i:i + 4]),
                             return_exceptions=True)
        await asyncio.sleep(0.15)
    await asyncio.sleep(1)


async def main():
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGTERM, signal.SIGINT):
        loop.add_signal_handler(sig, stopping.set)
    async with await connect() as db:
        await db.execute("LISTEN web_logout")
        async with serve(handle, "0.0.0.0", 8080, process_request=handshake,
                         ping_interval=10, ping_timeout=8, close_timeout=3,
                         compression=None, max_size=1024, server_header=None):
            listeners = [asyncio.create_task(listen(db)), asyncio.create_task(monitor())]
            reader = asyncio.create_task(consume())
            ending = asyncio.create_task(drain())
            try:
                done, _ = await asyncio.wait([*listeners, reader, ending], return_when=asyncio.FIRST_COMPLETED)
                for task in done:
                    task.result()
                if not stopping.is_set():
                    raise RuntimeError("Gateway task stopped")
                await asyncio.gather(ending, reader)
            finally:
                stopping.set()
                for task in listeners:
                    task.cancel()
                await asyncio.gather(*listeners, return_exceptions=True)
            print(json.dumps({"event": "drain.completed", "gateway": NAME}))


if __name__ == "__main__":
    asyncio.run(main())
