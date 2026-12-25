import json
import subprocess
import sys
import threading
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

from dataset import ROOT, SIZES, generate, reference

lock = threading.Lock()
state = {"state": "idle"}
published = ROOT / "current" / "report.json"
if published.exists():
    state.update(state="succeeded", run_id=published.resolve().parent.name)


def launch(run_id, dataset, mode):
    try:
        subprocess.run([sys.executable, "report.py", run_id, dataset, mode], check=True, timeout=420)
        with lock:
            state.update(state="succeeded")
    except Exception as error:
        print(error, file=sys.stderr)
        with lock:
            state.update(state="failed", error="Spark job failed. Check spark-runner logs.")


class Handler(BaseHTTPRequestHandler):
    def reply(self, status, obj):
        data = json.dumps(obj).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        if self.path != "/refresh":
            return self.reply(404, {})
        try:
            length = int(self.headers.get("Content-Length", 0))
            if not 0 < length <= 2048:
                raise ValueError
            data = json.loads(self.rfile.read(length))
            name, mode = data["dataset"], data["mode"]
            if name not in SIZES or mode not in ("shuffle", "broadcast", "salt", "recovery"):
                raise ValueError
        except (KeyError, TypeError, ValueError):
            return self.reply(422, {})
        with lock:
            if state["state"] == "running":
                return self.reply(409, dict(state))
            run_id = uuid.uuid4().hex
            (ROOT / run_id).mkdir()
            state.clear()
            state.update(state="running", run_id=run_id, dataset=name, mode=mode)
            threading.Thread(target=launch, args=(run_id, name, mode), daemon=True).start()
            snapshot = dict(state)
        self.reply(202, snapshot)

    def do_GET(self):
        url = urlsplit(self.path)
        if url.path == "/health":
            return self.reply(200, {"status": "ok"})
        if url.path == "/reference":
            name = parse_qs(url.query).get("dataset", ["small"])[0]
            if name not in SIZES:
                return self.reply(422, {})
            folder = generate(name)
            return self.reply(200, dict(data=json.loads((folder / "meta.json").read_text()),
                                        rows=reference(folder)))
        if url.path != "/status":
            return self.reply(404, {})
        with lock:
            snapshot = dict(state)
            if published.exists():
                snapshot["report"] = json.loads(published.read_text())
            if snapshot["state"] == "running":
                marker = ROOT / snapshot["run_id"] / "executor.json"
                if marker.exists():
                    snapshot["executor"] = json.loads(marker.read_text())
        self.reply(200, snapshot)


if __name__ == "__main__":
    for name in SIZES:
        generate(name)
    ThreadingHTTPServer(("0.0.0.0", 8095), Handler).serve_forever()
