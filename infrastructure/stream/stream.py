import json
import os
import re
import signal
import sys
import time
from pathlib import Path

from pyspark.sql import SparkSession, functions as F

TOPIC = "cart-events"
SCHEMA = "event_id string, session_id string, product_id string, category string, qty int, event_time timestamp"
ROOT = Path("/data")
MARKER = "__clock__"
args = json.loads(sys.argv[1]) if len(sys.argv) > 1 else {}
run = args.get("run", "live")
width = int(args.get("width", 10))
delay = int(args.get("delay", 2))
live = not args
if not re.fullmatch("[a-z0-9-]{1,64}", run) or width not in (5, 10) or delay not in (2, 12):
    raise ValueError("Invalid run")
folder = ROOT / run
folder.mkdir(parents=True, exist_ok=True)
checkpoint = folder / "checkpoint"
first_batch = None
spark = (SparkSession.builder.master("local[2]").appName("StarStore-" + run)
         .config("spark.ui.enabled", "false")
         .config("spark.sql.session.timeZone", "UTC")
         .config("spark.sql.shuffle.partitions", "2")
         .config("spark.sql.streaming.noDataMicroBatches.enabled", "true")
         .config("spark.sql.streaming.stateStore.maintenanceInterval", "30s")
         .getOrCreate())
spark.sparkContext.setLogLevel("ERROR")


def save(name, value):
    target = folder / name
    tmp = target.with_suffix(".tmp")
    with tmp.open("w") as file:
        json.dump(value, file, ensure_ascii=False)
        file.flush()
        os.fsync(file.fileno())
    os.replace(tmp, target)


def offsets(n):
    return json.dumps({TOPIC: {"0": n}})


def source(stream):
    reader = spark.readStream if stream else spark.read
    reader = (reader.format("kafka").option("kafka.bootstrap.servers", "broker:9092")
              .option("subscribe", TOPIC).option("failOnDataLoss", "true")
              .option("startingOffsets", "earliest" if live else offsets(args["start"])))
    if stream and not live:
        reader = reader.option("maxOffsetsPerTrigger", 1)
    if not stream and not live:
        reader = reader.option("endingOffsets", offsets(args["end"]))
    raw = reader.load()
    key = F.coalesce(F.col("key").cast("string"), F.lit(""))
    if live:
        raw = raw.where(~key.startswith("lab5:"))
    else:
        raw = raw.where((key == ("lab5:" + args["key"])) & (F.col("offset") < args["end"]))
    return (raw.select(F.from_json(F.col("value").cast("string"), SCHEMA).alias("cart"))
            .select("cart.*").na.drop()
            .where("qty > 0 AND length(category) > 0 AND length(event_id) > 0"))


def rows(frame):
    return [dict(category=row.category, start=int(row.start), end=int(row.end),
                 additions=int(row.additions)) for row in frame.collect() if row.category != MARKER]


def project(grouped):
    return grouped.select("category", F.col("window.start").cast("long").alias("start"),
                          F.col("window.end").cast("long").alias("end"), "additions")


def ordered(items):
    return sorted(items, key=lambda row: (row["start"], row["category"]))


def result(items):
    return dict(run=run, window_minutes=width, delay_minutes=delay, rows=ordered(items))


def batch(limit=None):
    events = source(False)
    if limit is None:
        maximum = events.select(F.max(F.col("event_time").cast("long"))).first()[0]
        limit = (maximum or 0) - delay * 60
    grouped = (events.where(F.col("category") != MARKER).dropDuplicates(["event_id", "event_time"])
               .groupBy(F.window("event_time", f"{width} minutes"), "category")
               .agg(F.count("*").alias("additions")))
    save("batch.json", result(rows(project(grouped).where(F.col("end") <= limit))))


def consume_fault(batch_id):
    if live or not args.get("fault") or os.getenv("FAULTS") != "on":
        return
    marker = Path("/faults") / ("stream_after_commit_" + run)
    try:
        marker.unlink()
    except FileNotFoundError:
        return
    save("crash.json", {"batch_id": batch_id})
    print(json.dumps({"event": "fault.hit", "place": "stream_after_commit",
                      "run": run, "batch_id": batch_id}), flush=True)
    os.kill(os.getpid(), signal.SIGKILL)


def write_batch(frame, batch_id):
    global first_batch
    if first_batch is None:
        first_batch = time.monotonic()
    changes = rows(frame)
    if not changes:
        return
    path = folder / "panel.json"
    state = json.loads(path.read_text()) if path.exists() else result([])
    previous = state.get("last_batch", -1)
    if previous == batch_id:
        save("replayed.json", {"batch_id": batch_id})
    merged = {(r["category"], r["start"]): r for r in state["rows"]}
    for item in changes:
        merged[item["category"], item["start"]] = item
    saved = result(list(merged.values()))
    saved["last_batch"] = batch_id
    saved["first_final_ms"] = state.get("first_final_ms", round((time.monotonic() - first_batch) * 1000))
    saved["first_final_batch"] = state.get("first_final_batch", batch_id)
    save("panel.json", saved)
    consume_fault(batch_id)
    if live:
        batch(max(item["end"] for item in saved["rows"]))


events = source(True).withWatermark("event_time", f"{delay} minutes")
windows = events.groupBy(F.window("event_time", f"{width} minutes"), "category").agg(
    F.size(F.collect_set("event_id")).alias("additions"))
writer = (project(windows).writeStream.outputMode("append")
          .option("checkpointLocation", str(checkpoint)).foreachBatch(write_batch))
if live:
    for name in ("panel.json", "batch.json"):
        if not (folder / name).exists():
            save(name, result([]))
    query = writer.trigger(processingTime="3 seconds").start()
    while not query.awaitTermination(5):
        Path("/tmp/stream-ready").touch()
else:
    query = writer.trigger(availableNow=True).start()
    query.awaitTermination()
    batch()
    metrics = []
    for progress in query.recentProgress:
        metrics.append(dict(batch=progress["batchId"], rows=progress["numInputRows"],
                            watermark=progress.get("eventTime", {}).get("watermark"),
                            dropped=sum(op["numRowsDroppedByWatermark"] for op in progress["stateOperators"])))
    print("PROGRESS " + json.dumps(metrics))
    if args.get("fault"):
        assert (folder / "replayed.json").read_text() == (folder / "crash.json").read_text()
        print("REPLAY_CONFIRMED")
    spark.stop()
