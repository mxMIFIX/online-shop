import json
import sys
from confluent_kafka import Producer

data = json.load(sys.stdin)
producer = Producer({"bootstrap.servers": "broker:9092", "enable.idempotence": True, "message.timeout.ms": 20000})
offsets = []


def confirm(err, message):
    if err:
        raise RuntimeError(str(err))
    offsets.append(message.offset())


for event in data["events"]:
    producer.produce("cart-events", partition=0, key="lab5:" + data["key"],
                     value=json.dumps(event).encode(), on_delivery=confirm)
if producer.flush(25) or len(offsets) != len(data["events"]):
    raise RuntimeError("Incomplete Kafka publication")
print(json.dumps({"start": min(offsets), "end": max(offsets) + 1}))
