import json
import os
import socket
import statistics
import sys
import time
from pathlib import Path

from dataset import ROOT, HOT, generate, keyed, reference, write_json


def task_stats(directory):
    stages = {}
    losses = []
    retries = []
    executors = set()
    for file in directory.iterdir():
        if not file.is_file() or file.name.startswith("."):
            continue
        with file.open() as stream:
            for line in stream:
                event = json.loads(line)
                kind = event["Event"]
                if kind == "SparkListenerExecutorRemoved":
                    losses.append(dict(id=event["Executor ID"], reason=event.get("Removed Reason")))
                if kind != "SparkListenerTaskEnd":
                    continue
                info = event["Task Info"]
                executors.add(info["Executor ID"])
                if event["Task End Reason"]["Reason"] != "Success":
                    retries.append(dict(stage=event["Stage ID"], executor=info["Executor ID"],
                                        reason=event["Task End Reason"]["Reason"]))
                    continue
                metrics = event.get("Task Metrics") or {}
                shuffle = metrics.get("Shuffle Read Metrics", {})
                stages.setdefault(event["Stage ID"], []).append({
                    "partition": info["Index"], "executor": info["Executor ID"],
                    "ms": info["Finish Time"] - info["Launch Time"],
                    "read_rows": shuffle.get("Total Records Read", 0),
                    "read_bytes": shuffle.get("Remote Bytes Read", 0) + shuffle.get("Local Bytes Read", 0),
                    "write_rows": metrics.get("Shuffle Write Metrics", {}).get("Shuffle Records Written", 0),
                })
    summaries = []
    for stage, tasks in sorted(stages.items()):
        durations = [t["ms"] for t in tasks]
        reads = [t["read_rows"] for t in tasks]
        summaries.append(dict(stage=stage, tasks=tasks, median_ms=statistics.median(durations),
                              max_ms=max(durations), max_read_rows=max(reads),
                              median_read_rows=statistics.median(reads), total_read_rows=sum(reads)))
    if not summaries:
        raise RuntimeError("Spark task metrics missing")
    return dict(stages=summaries, lost=losses, retries=retries, executors=sorted(executors))


def run(folder, dataset, mode):
    from pyspark.sql import SparkSession, functions as f
    source = generate(dataset)
    meta = json.loads((source / "meta.json").read_text())
    logs = folder / "events"
    logs.mkdir()
    spark = (SparkSession.builder.master("spark://spark-master:7077").appName("StarStore-" + folder.name)
             .config("spark.driver.host", "spark-runner").config("spark.driver.bindAddress", "0.0.0.0")
             .config("spark.ui.enabled", "false").config("spark.sql.session.timeZone", "UTC")
             .config("spark.eventLog.enabled", "true").config("spark.eventLog.compress", "false")
             .config("spark.eventLog.dir", logs.as_uri()).config("spark.sql.adaptive.enabled", "false")
             .config("spark.sql.autoBroadcastJoinThreshold", "-1")
             .config("spark.sql.shuffle.partitions", "8").config("spark.sql.files.maxPartitionBytes", "1048576")
             .config("spark.cores.max", "2").config("spark.executor.cores", "1")
             .config("spark.executor.memory", "768m").config("spark.task.maxFailures", "4")
             .getOrCreate())
    try:
        spark.sparkContext.setLogLevel("WARN")
        app = spark.sparkContext.applicationId
        sales = spark.read.parquet(str(source / "history.parquet")).drop("category")
        products = spark.read.parquet(str(source / "products.parquet")).select("product_id", "category")
        if mode == "recovery":
            marker = str(folder / "executor.json")

            def hold_once(rows):
                from pyspark import TaskContext
                if TaskContext.get().attemptNumber() == 0:
                    try:
                        with open(marker + ".lock", "x"):
                            pass
                    except FileExistsError:
                        pass
                    else:
                        with open(marker + ".tmp", "w") as out:
                            json.dump(dict(worker=socket.gethostname(), app=app), out)
                        os.replace(marker + ".tmp", marker)
                        time.sleep(30)
                yield from rows

            sales = spark.createDataFrame(sales.rdd.mapPartitions(hold_once), sales.schema)
        if mode == "salt":
            sales = sales.withColumn("salt", f.when(f.col("product_id") == HOT,
                                     f.pmod(f.xxhash64("order_id"), f.lit(16))).otherwise(f.lit(0)).cast("int"))
            products = products.withColumn("salt", f.explode(f.when(f.col("product_id") == HOT,
                                          f.sequence(f.lit(0), f.lit(15))).otherwise(f.array(f.lit(0)))))
            joined = sales.join(products.hint("merge"), ["product_id", "salt"])
        elif mode == "broadcast":
            joined = sales.join(f.broadcast(products), "product_id")
        else:
            joined = sales.join(products.hint("merge"), "product_id")
        week = f.date_format(f.date_trunc("week", f.expr("timestamp_millis(created)")), "yyyy-MM-dd")
        frame = (joined.withColumn("week", week).groupBy("category", "week")
                 .agg(f.count("*").alias("orders"), f.sum("qty").alias("units"),
                      f.sum("amount_minor").alias("revenue_minor")))
        started = time.perf_counter()
        result = [r.asDict() for r in frame.collect()]
        elapsed = round((time.perf_counter() - started) * 1000, 2)
        plan = frame._jdf.queryExecution().executedPlan().toString()
        (folder / "plan.txt").write_text(plan)
    finally:
        spark.stop()
    stats = task_stats(logs)
    if mode == "recovery" and (not stats["lost"] or not stats["retries"]):
        raise RuntimeError("Executor loss during active task not confirmed")
    if keyed(result) != keyed(reference(source)):
        raise RuntimeError("Report does not match the independent reference")
    report = dict(run_id=folder.name, application=app, mode=mode, data=meta, elapsed_ms=elapsed,
                  matches=True, rows=sorted(result, key=lambda r: (r["category"], r["week"])),
                  plan=plan, metrics=stats)
    write_json(folder / "report.json", report)
    link = ROOT / ("next-" + folder.name)
    link.symlink_to(folder, target_is_directory=True)
    os.replace(link, ROOT / "current")


if __name__ == "__main__":
    run(ROOT / sys.argv[1], sys.argv[2], sys.argv[3])
