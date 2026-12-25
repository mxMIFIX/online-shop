import hmac
import json
import os
import threading
import time
import urllib.request
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import ray


@ray.remote(max_retries=3, retry_exceptions=False, num_cpus=1)
def process_order(order_id, qty):
    time.sleep((80 + int(order_id[:4], 16) % 321) / 1000)
    execution = str(uuid.uuid4())
    payload = dict(order_id=order_id, approved=qty <= 50, execution=execution)
    req = urllib.request.Request(
        'http://api:3000/internal/effects',
        data=json.dumps(payload).encode(),
        headers={'Content-Type': 'application/json',
                 'Authorization': 'Bearer ' + os.environ['RAY_SECRET']},
    )
    with urllib.request.urlopen(req, timeout=15) as response:
        result = json.load(response)
    if result['order_id'] != order_id:
        raise ValueError('Unexpected decision')
    fault = 'after_effect_before_ack'
    if os.environ.get('FAULTS') == 'on' and not result['replayed'] and result['decision'] == 'done':
        try:
            marker = Path('/faults') / fault
            expected = marker.read_text().strip()
            if expected and expected != order_id:
                return result
            marker.unlink()
        except FileNotFoundError:
            pass
        else:
            print(json.dumps(dict(event='fault.hit', place=fault, order_id=order_id,
                                  execution=execution, pid=os.getpid())), flush=True)
            os._exit(71)
    return result


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, status, obj):
        data = json.dumps(obj).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path != '/health':
            return self.reply(404, {})
        ready = ray.cluster_resources().get('CPU', 0) >= 1
        self.reply(200 if ready else 503, {'ready': ready})

    def do_POST(self):
        if self.path != '/dispatch':
            return self.reply(404, {})
        if not hmac.compare_digest(self.headers.get('Authorization', ''),
                                   'Bearer ' + os.environ['RAY_SECRET']):
            return self.reply(401, {})
        try:
            size = int(self.headers['Content-Length'])
            if not 1 <= size <= 1024:
                raise ValueError()
            job = json.loads(self.rfile.read(size))
            order_id = str(uuid.UUID(job['order_id']))
            qty = job['qty']
            if type(qty) is not int or not 1 <= qty <= 100:
                raise ValueError()
        except (ValueError, KeyError, TypeError, AttributeError):
            return self.reply(400, {})
        if not slots.acquire(blocking=False):
            return self.reply(503, {})
        ref = None
        try:
            ref = process_order.remote(order_id, qty)
            result = ray.get(ref, timeout=60)
        except ray.exceptions.GetTimeoutError:
            if ref is not None:
                ray.cancel(ref, force=True)
            return self.reply(504, {})
        except Exception as exc:
            print(json.dumps(dict(event='ray.error', order_id=order_id, error=type(exc).__name__)))
            return self.reply(502, {})
        finally:
            slots.release()
        self.reply(200, result)


if __name__ == '__main__':
    slots = threading.BoundedSemaphore(int(os.environ['IN_FLIGHT_LIMIT']))
    ray.init(address='auto', log_to_driver=True)
    ThreadingHTTPServer(('0.0.0.0', 8090), Handler).serve_forever()
