import json
import os
import signal
import sys
import time
import urllib.request
from pathlib import Path

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from confluent_kafka import Consumer, Producer

TOPIC = "domain-events"
HANDLER = "payment-acquirer"
KAFKA = {"bootstrap.servers": "broker:9092"}


stopping = False


def stop(signum, frame):
    global stopping
    stopping = True


def log(stage, envelope, **extra):
    print(json.dumps(dict(stage=stage, event_id=envelope["id"], type=envelope["type"],
                          trace_id=envelope["traceparent"].split("-")[1], **envelope["data"], **extra)), flush=True)


def crash(stage, event):
    if os.environ.get("FAULTS") != "on":
        return
    marker = Path("/faults") / stage
    try:
        order = marker.read_text(encoding="utf-8-sig").strip()
        if order and order != event["data"]["order_id"]:
            return
        marker.unlink()
    except FileNotFoundError:
        return
    log(stage, event, event="fault.hit", place=stage)
    os._exit(71)


def envelope(row):
    return {"specversion": "1.0", "id": str(row["id"]), "type": row["event_type"],
            "source": "/starstore/orders", "subject": str(row["order_id"]),
            "datacontenttype": "application/json", "time": row["created_at"].isoformat(),
            "traceparent": row["traceparent"],
            "data": {"order_id": str(row["order_id"]), "version": row["entity_version"],
                     "operation_id": str(row["operation_id"]) if row["operation_id"] else None}}


def publish(db):
    producer = Producer({**KAFKA, "enable.idempotence": True, "message.timeout.ms": 12000})
    while not stopping:
        with db.transaction():
            rows = db.execute("""SELECT * FROM outbox_events WHERE published_at IS NULL
                ORDER BY created_at,id LIMIT 20 FOR UPDATE SKIP LOCKED""").fetchall()
            for row in rows:
                if stopping:
                    break
                event = envelope(row)
                if event["type"] == "payment.succeeded":
                    crash("publisher_before_send", event)
                answers = []
                producer.produce(TOPIC, key=event["subject"], value=json.dumps(event),
                                 headers={"traceparent": event["traceparent"], "content-type": "application/cloudevents+json"},
                                 on_delivery=lambda err, msg: answers.append(err))
                if producer.flush(15) or answers != [None]:
                    raise RuntimeError("Kafka did not confirm publication")
                db.execute("UPDATE outbox_events SET published_at=clock_timestamp() WHERE id=%s", (row["id"],))
                log("published", event)
        with db.transaction():
            notices = db.execute("""SELECT id,user_id,position FROM notifications
                WHERE published_at IS NULL ORDER BY created_at,id
                LIMIT 30 FOR UPDATE SKIP LOCKED""").fetchall()
            for item in notices:
                if stopping:
                    break
                ack = []
                producer.produce("notifications", key=str(item["user_id"]),
                                 value=json.dumps({"id": str(item["id"]), "position": item["position"]}),
                                 on_delivery=lambda err, msg: ack.append(err))
                if producer.flush(15) or ack != [None]:
                    raise RuntimeError("Kafka did not confirm notification")
                db.execute("UPDATE notifications SET published_at=clock_timestamp() WHERE id=%s", (item["id"],))
        if not rows and not notices:
            time.sleep(0.25)


def prepare(db, event):
    data = event["data"]
    with db.transaction():
        row = db.execute("""SELECT p.id,p.state,p.order_id,o.total_minor,
                floor(extract(epoch FROM o.expires_at)*1000)::bigint AS expires_ms
            FROM payment_operations p JOIN shop_orders o ON p.order_id=o.id
            JOIN outbox_events e ON e.operation_id=p.id AND e.order_id=o.id
            WHERE e.id=%s AND e.event_type='payment.requested' AND p.id=%s AND o.id=%s
            AND o.payment_id=p.id AND o.status='held' AND p.state IN ('pending','running')
            FOR UPDATE OF p""", (event["id"], data["operation_id"], data["order_id"])).fetchone()
        if row and row["state"] == "pending":
            db.execute("UPDATE payment_operations SET state='running',version=version+1 WHERE id=%s", (row["id"],))
        return row


def charge(row, event):
    key = str(row["id"])
    body = dict(order_id=str(row["order_id"]), amount_minor=row["total_minor"],
                currency="UAH", expires_ms=row["expires_ms"])
    request = urllib.request.Request("http://external-sim:8090/charge", json.dumps(body).encode(),
                                     {"Content-Type": "application/json", "Idempotency-Key": key,
                                      "traceparent": event["traceparent"]})
    with urllib.request.urlopen(request, timeout=11) as response:
        result = json.load(response)
    if (result.get("key") != key or result.get("order_id") != body["order_id"]
            or result.get("amount_minor") != body["amount_minor"] or result.get("currency") != "UAH"
            or result.get("status") not in ("accepted", "rejected")
            or (result["status"] == "accepted") != bool(result.get("effect_id"))):
        raise ValueError("Unconfirmed payment")
    return result


def finish(db, event, result):
    ok = result["status"] == "accepted"
    with db.transaction():
        inserted = db.execute("""INSERT INTO processed_messages(handler,event_id) VALUES(%s,%s)
              ON CONFLICT DO NOTHING RETURNING event_id""", (HANDLER, event["id"])).fetchone()
        if not inserted:
            return
        op = db.execute("""UPDATE payment_operations SET state=%s, result=%s, version=version+1
            WHERE id=%s AND state='running' RETURNING user_id,order_id,id""",
                        ("succeeded" if ok else "failed", Jsonb(result), result["key"])).fetchone()
        if not op:
            raise RuntimeError("Unexpected operation state")
        order = db.execute("""UPDATE shop_orders SET payment_id=NULL, version=version+1,
              status=CASE WHEN %s THEN 'paid' ELSE status END
              WHERE id=%s AND payment_id=%s AND status='held' RETURNING version""",
                           (ok, op["order_id"], op["id"])).fetchone()
        if not order:
            raise RuntimeError("Reservation lost")
        message = "Час резерву минув" if result.get("reason") == "expired" else "Банк відхилив оплату"
        if ok:
            rows = db.execute("""SELECT p.title, s.qty FROM order_lines l
                               JOIN products p ON p.id=l.product_id
                               JOIN stock s ON s.product_id=l.product_id
                               WHERE l.order_id=%s ORDER BY p.title,p.id""", (op["order_id"],)).fetchall()
            balances = [f"{row['title']}: залишилося {row['qty']} шт." for row in rows]
            message = "Замовлення оплачено. " + " ".join(balances)
        db.execute("""INSERT INTO notifications(user_id,operation_id,message) VALUES(%s,%s,%s)""",
                   (op["user_id"], op["id"], message))
        db.execute("""INSERT INTO outbox_events(event_type,order_id,entity_version,operation_id,traceparent)
                      VALUES(%s,%s,%s,%s,%s)""",
                   ("payment.succeeded" if ok else "payment.failed", op["order_id"], order["version"],
                    op["id"], event["traceparent"]))
    log("committed", event)


def consume(db):
    consumer = Consumer({**KAFKA, "group.id": HANDLER, "auto.offset.reset": "earliest",
                         "enable.auto.commit": False, "enable.auto.offset.store": False})
    try:
        consumer.subscribe([TOPIC])
        process_messages(db, consumer)
    finally:
        consumer.close()


def process_messages(db, consumer):
    while not stopping:
        msg = consumer.poll(1)
        if stopping:
            break
        if msg is None:
            continue
        if msg.error():
            raise RuntimeError(str(msg.error()))
        event = json.loads(msg.value())
        if event.get("specversion") != "1.0":
            raise ValueError("Unsupported CloudEvents version")
        if event["type"] == "payment.requested":
            row = prepare(db, event)
            if row:
                log("charging", event)
                try:
                    result = charge(row, event)
                except (OSError, ValueError):
                    log("external_retry", event)
                    time.sleep(2)
                    consumer.seek(msg_topic(msg))
                    continue
                crash("after_external_before_commit", event)
                finish(db, event, result)
            elif not db.execute("SELECT 1 FROM processed_messages WHERE handler=%s AND event_id=%s",
                                (HANDLER, event["id"])).fetchone():
                log("unconfirmed", event)
                consumer.seek(msg_topic(msg))
                time.sleep(1)
                continue
        consumer.commit(message=msg, asynchronous=False)


def msg_topic(msg):
    from confluent_kafka import TopicPartition
    return TopicPartition(msg.topic(), msg.partition(), msg.offset())


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    with psycopg.connect(host=os.environ["DB_HOST"], port=os.environ["DB_PORT"],
                         user=os.environ["DB_USER"], password=os.environ["DB_PASSWORD"],
                         dbname=os.environ["DB_NAME"], autocommit=True, row_factory=dict_row) as connection:
        {"publisher": publish, "worker": consume}[sys.argv[1]](connection)

    print(json.dumps({"event": "drain.completed", "role": sys.argv[1]}), flush=True)
