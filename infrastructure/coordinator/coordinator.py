import base64
import json
import os
import time
from urllib.request import Request, urlopen
from uuid import uuid4

import psycopg
from psycopg.rows import dict_row

SCOPE = os.getenv("SHIPMENT_SCOPE", "live")
OWNER = os.environ["OWNER"]
TTL = 5
clock = 0


def encode(value):
    return base64.b64encode(value.encode()).decode()


KEY = encode("/starstore/shipping/" + SCOPE)


def log(event, received=0, **fields):
    global clock
    clock = max(clock, received) + 1
    print(json.dumps(dict(event=event, scope=SCOPE, owner=OWNER, clock=clock, **fields)))
    return clock


def etcd(path, payload):
    request = Request("http://etcd:2379/v3/" + path, json.dumps(payload).encode(),
                      {"Content-Type": "application/json"})
    with urlopen(request, timeout=2) as response:
        if path == "lease/keepalive":
            return json.loads(response.readline())["result"]
        return json.load(response)


def acquire():
    if etcd("kv/range", {"key": KEY}).get("kvs"):
        return None
    lease = str(etcd("lease/grant", {"TTL": str(TTL)})["ID"])
    result = etcd("kv/txn", {
        "compare": [{"key": KEY, "target": "VERSION", "result": "EQUAL", "version": "0"}],
        "success": [{"request_put": {"key": KEY, "value": encode(OWNER), "lease": lease}}],
    })
    if result.get("succeeded"):
        return lease, int(result["header"]["revision"])
    return None


def renew(lease):
    reply = etcd("lease/keepalive", {"ID": lease})
    return str(reply.get("ID")) == lease and int(reply.get("TTL", 0)) > 0


def apply(db, generation, order=None, wave=None):
    sent = log("register.send" if order is None else "include.send",
               generation=generation, order_id=str(order) if order else None)
    h = db.execute("SELECT * FROM shipment_apply(%s,%s,%s,%s,%s,%s)",
                   (SCOPE, OWNER, generation, sent, order, wave)).fetchone()
    log("resource.reply", h["clock"], generation=generation, history_id=h["id"],
        resource_clock=h["clock"], reason=h["reason"], accepted=h["accepted"])
    return h["accepted"]


def pending(db):
    return db.execute("""
        SELECT r.id FROM order_requests r
        WHERE r.state='done' AND r.paid_minor IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM shipment_items i WHERE i.scope='live' AND i.order_id=r.id)
        ORDER BY r.created_at,r.id LIMIT 20
    """).fetchall()


def experiment(db, lease, generation, fixture):
    wave = uuid4()
    if OWNER == "coordinator-a":
        log("wave.prepared", generation=generation, wave_id=str(wave))
        next_ping = time.monotonic() + 1
        end = time.monotonic() + 150
        while time.monotonic() < end:
            if db.execute("SELECT released FROM shipment_roles WHERE scope=%s", (SCOPE,)).fetchone()["released"]:
                break
            if time.monotonic() >= next_ping:
                if not renew(lease):
                    break
                next_ping = time.monotonic() + 1
            time.sleep(0.15)
        else:
            raise TimeoutError("Experiment barrier expired")
    apply(db, generation, fixture, wave)


def lead(db, lease, generation):
    if not renew(lease) or not apply(db, generation):
        return
    if SCOPE != "live":
        role = db.execute("SELECT fixture FROM shipment_roles WHERE scope=%s", (SCOPE,)).fetchone()
        experiment(db, lease, generation, role["fixture"])
    while renew(lease):
        if SCOPE == "live":
            wave = uuid4()
            start = time.monotonic()
            for row in pending(db):
                if time.monotonic() - start >= 1:
                    break
                if not apply(db, generation, row["id"], wave):
                    return
        time.sleep(1)
    log("lease.lost", generation=generation)


def main():
    with psycopg.connect(autocommit=True, row_factory=dict_row, connect_timeout=5,
                         options="-c statement_timeout=3000") as db:
        while True:
            try:
                result = acquire()
                if result:
                    lead(db, *result)
            except (OSError, ValueError, KeyError) as exc:
                log("etcd.error", error=str(exc))
            time.sleep(0.35)


if __name__ == "__main__":
    main()
