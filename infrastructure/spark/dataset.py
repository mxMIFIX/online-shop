from datetime import datetime, timezone, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
import json
import os
import random
import uuid

import pyarrow as pa
import pyarrow.parquet as pq

ROOT = Path(os.environ.get("REPORT_ROOT", "/data"))
SIZES = {"small": 240, "large": 200000}
SEED = 13004
START = 1793577600000
DAY = 86400000
CATEGORIES = ["audio", "keyboards", "mice", "video", "accessories"]
HOT = str(uuid.UUID(int=1))


def write_json(path, value):
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps(value, ensure_ascii=False, indent=2))
    os.replace(temp, path)


def generate(name):
    target = ROOT / ("c13-v1-" + name)
    if target.is_dir():
        return target
    ROOT.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=ROOT) as work:
        folder = Path(work) / "input"
        folder.mkdir()
        rng = random.Random(SEED)
        products = []
        for i in range(500):
            category = CATEGORIES[i % len(CATEGORIES)]
            price = [320000, 250000, 120000, 180000, 45000][i % 5] + 100 * rng.randrange(400)
            products.append(dict(product_id=str(uuid.UUID(int=i + 1)), category=category,
                                 title=f"{category}-{i + 1}", price_minor=price))
        products[0].update(title="Gaming Headphones", price_minor=320000)
        pq.write_table(pa.Table.from_pylist(products), folder / "products.parquet")
        count = SIZES[name]
        indices = [0] * (count // 2) + [rng.randrange(1, len(products)) for _ in range(count // 2)]
        rng.shuffle(indices)
        rows = []
        for i, index in enumerate(indices):
            item = products[index]
            qty = rng.choice([1, 1, 1, 2, 3])
            offset = rng.randrange(56 * DAY)
            if index == 0 and rng.random() < 0.65:
                offset = 25 * DAY + rng.randrange(DAY)
            if i < 2:
                offset = 7 * DAY - 1 + i
            rows.append(dict(order_id=str(uuid.UUID(int=SEED * 1000000 + i)),
                             product_id=item["product_id"], category=item["category"],
                             created=START + offset, qty=qty, amount_minor=qty * item["price_minor"]))
        pq.write_table(pa.Table.from_pylist(rows), folder / "history.parquet", row_group_size=25000)
        files = {f.name: f.stat().st_size for f in sorted(folder.glob("*.parquet"))}
        meta = dict(dataset=name, seed=SEED, rows=count, hot_product=HOT,
                    hot_share=sum(r["product_id"] == HOT for r in rows) / count,
                    files=files, bytes=sum(files.values()), pyarrow=pa.__version__)
        write_json(folder / "meta.json", meta)
        folder.rename(target)
    return target


def reference(folder):
    catalog = {p["product_id"]: p["category"] for p in pq.read_table(folder / "products.parquet").to_pylist()}
    groups = {}
    for batch in pq.ParquetFile(folder / "history.parquet").iter_batches(batch_size=8192):
        for row in batch.to_pylist():
            category = catalog[row["product_id"]]
            if category != row["category"]:
                raise ValueError("Invalid category")
            day = datetime.fromtimestamp(row["created"] // 1000, timezone.utc).date()
            monday = (day - timedelta(days=day.weekday())).isoformat()
            group = groups.setdefault((category, monday), dict(category=category, week=monday,
                                      orders=0, units=0, revenue_minor=0))
            group["orders"] += 1
            group["units"] += row["qty"]
            group["revenue_minor"] += row["amount_minor"]
    return [groups[k] for k in sorted(groups)]


def keyed(rows):
    index = {(r["category"], r["week"]): r for r in rows}
    if len(index) != len(rows):
        raise ValueError("Duplicate report key")
    return index
