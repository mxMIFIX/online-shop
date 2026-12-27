import hashlib
import json
import os
import random
import re
import sqlite3
import time
import uuid
from contextlib import closing
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit


class Acquirer:
    def __init__(self, path, env):
        self.path = path
        Path(path).parent.mkdir(parents=True, exist_ok=True)
        low, high = map(int, env.get("SIM_DELAY_MS", "2000-8000").split("-"))
        self.delay = low, high
        self.seed = env.get("SIM_SEED") or uuid.uuid4().hex
        self.reject = float(env.get("SIM_REJECT_SHARE", "0.15"))
        self.error = float(env.get("SIM_ERROR_SHARE", "0.05"))
        self.until = time.monotonic() + int(env.get("SIM_UNAVAILABLE_SECONDS", "0"))
        if not (0 <= low <= high <= 120000 and 0 <= self.error <= 1 and
                0 <= self.reject <= 1 - self.error):
            raise ValueError("Invalid SIM settings")
        with closing(sqlite3.connect(path)) as db:
            db.executescript("""
                PRAGMA journal_mode=WAL;
                CREATE TABLE IF NOT EXISTS charges (
                    k TEXT PRIMARY KEY, payload TEXT NOT NULL,
                    attempts INTEGER NOT NULL DEFAULT 0, result TEXT,
                    effect_id TEXT UNIQUE
                );
            """)

    def charge(self, key, data):
        if not re.fullmatch(r"[A-Za-z0-9._:-]{1,128}", key):
            return 400, {"error": "Invalid Idempotency-Key"}
        if (not isinstance(data, dict) or set(data) - {"expires_ms"} != {"order_id", "amount_minor", "currency"}
                or type(data["amount_minor"]) is not int or not 0 < data["amount_minor"] <= 2**53 - 1
                or data["currency"] != "UAH" or not isinstance(data["order_id"], str)):
            return 422, {"error": "Expected order_id, positive amount_minor and UAH"}
        try:
            order = str(uuid.UUID(data["order_id"]))
        except ValueError:
            return 422, {"error": "Invalid order_id"}
        if time.monotonic() < self.until:
            return 503, {"status": "unavailable"}
        deadline = data.get("expires_ms")
        if deadline is not None and (type(deadline) is not int or deadline <= 0):
            return 422, {"error": "Invalid expires_ms"}
        values = [order, data["amount_minor"], "UAH"]
        payload = json.dumps(values if deadline is None else values + [deadline])
        with closing(sqlite3.connect(self.path, timeout=10)) as db:
            with db:
                db.execute("INSERT OR IGNORE INTO charges(k,payload) VALUES(?,?)", (key, payload))
                saved, result, attempt = db.execute(
                    "SELECT payload,result,attempts FROM charges WHERE k=?", (key,)
                ).fetchone()
                if saved != payload:
                    return 409, {"error": "Key already used with another payment"}
                if result:
                    return 200, json.loads(result)
                db.execute("UPDATE charges SET attempts=attempts+1 WHERE k=?", (key,))
            rng = random.Random(hashlib.sha256(f"{self.seed}:{key}:{attempt}".encode()).digest())
            time.sleep(rng.randint(*self.delay) / 1000)
            roll = rng.random()
            if roll < self.error:
                return 503, {"status": "unavailable"}
            expired = deadline is not None and time.time_ns() // 1000000 >= deadline
            accepted = not expired and roll >= self.error + self.reject
            effect = str(uuid.uuid4()) if accepted else None
            reply = {"key": key, "order_id": order, "amount_minor": data["amount_minor"],
                     "currency": "UAH", "status": "accepted" if accepted else "rejected",
                     "effect_id": effect, "reason": None if accepted else ("expired" if expired else "antifraud_declined")}
            with db:
                db.execute("UPDATE charges SET result=?,effect_id=? WHERE k=? AND result IS NULL",
                           (json.dumps(reply), effect, key))
                final = db.execute("SELECT result FROM charges WHERE k=?", (key,)).fetchone()[0]
            return 200, json.loads(final)

    def effects(self, keys):
        with closing(sqlite3.connect(self.path)) as db:
            rows = {}
            if keys:
                query = "SELECT k,result,effect_id FROM charges WHERE k IN (" + ",".join("?" * len(keys)) + ")"
                rows.update(dict.fromkeys(keys, {"effects": 0, "ids": [], "result": None}))
            else:
                query = "SELECT k,result,effect_id FROM charges"
            for key, result, effect in db.execute(query, keys):
                rows[key] = {"effects": int(bool(effect)), "ids": [effect] if effect else [],
                             "result": json.loads(result)["status"] if result else None}
        return {"effects": rows, "total_effects": sum(row["effects"] for row in rows.values()),
                "keys_with_duplicates": [k for k, row in rows.items() if row["effects"] > 1]}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass

    def reply(self, status, data):
        body = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        if status == 503:
            self.send_header("Retry-After", "2")
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_GET(self):
        url = urlsplit(self.path)
        if url.path == "/health":
            return self.reply(200, {"status": "ok"})
        if url.path == "/effects":
            keys = parse_qs(url.query).get("key", [])
            if len(keys) > 500:
                return self.reply(400, {"error": "Too many keys"})
            return self.reply(200, self.server.bank.effects(keys))
        self.reply(404, {"error": "Not found"})

    def do_POST(self):
        url = urlsplit(self.path)
        if url.path == "/admin/unavailable":
            if not self.server.allow_faults:
                return self.reply(404, {"error": "Not found"})
            if self.headers.get("Origin") or self.headers.get("Sec-Fetch-Site") == "cross-site":
                return self.reply(403, {"error": "Browser requests not allowed"})
            values = parse_qs(url.query, keep_blank_values=True).get("seconds", ["10"])
            if len(values) != 1 or not re.fullmatch(r"[0-9]{1,3}", values[0]) or int(values[0]) > 120:
                return self.reply(422, {"error": "Expected 0 to 120 seconds"})
            seconds = int(values[0])
            self.server.bank.until = time.monotonic() + seconds
            return self.reply(200, {"unavailable_for_s": seconds})
        if self.path != "/charge":
            return self.reply(404, {"error": "Not found"})
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 8192:
                return self.reply(413 if size > 8192 else 400, {"error": "Invalid size"})
            data = json.loads(self.rfile.read(size))
        except (ValueError, RecursionError):
            return self.reply(400, {"error": "Invalid JSON"})
        try:
            self.reply(*self.server.bank.charge(self.headers.get("Idempotency-Key", ""), data))
        except sqlite3.Error:
            self.reply(503, {"status": "unavailable"})


def create_server(address, env):
    bank = Acquirer(env.get("SIM_STATE_FILE", "/data/charges.sqlite"), env)
    server = ThreadingHTTPServer(address, Handler)
    server.bank = bank
    server.allow_faults = env.get("FAULTS") == "on"
    return server


if __name__ == "__main__":
    with create_server(("0.0.0.0", 8090), os.environ) as server:
        server.serve_forever()
