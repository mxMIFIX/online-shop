import json
import tempfile
import threading
import unittest
import time
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPConnection
from server import create_server


class SimulatorTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.data = dict(order_id="00000000-0000-4000-8000-000000000001", amount_minor=45000, currency="UAH")
        self.start()

    def start(self, reject=0, error=0, unavailable=0):
        if hasattr(self, "server"):
            self.stop()
        self.server = create_server(("127.0.0.1", 0), {
            "SIM_STATE_FILE": self.tmp.name + "/test.db", "SIM_DELAY_MS": "10-20",
            "SIM_REJECT_SHARE": reject, "SIM_ERROR_SHARE": error,
            "SIM_UNAVAILABLE_SECONDS": unavailable, "SIM_SEED": "lab"
        })
        threading.Thread(target=self.server.serve_forever, args=(0.01,), daemon=True).start()

    def stop(self):
        self.server.shutdown()
        self.server.server_close()

    def tearDown(self):
        self.stop()

    def call(self, path="/charge", key="test"):
        conn = HTTPConnection(*self.server.server_address, timeout=5)
        try:
            if path == "/charge":
                conn.request("POST", path, json.dumps(self.data), {"Idempotency-Key": key})
            else:
                conn.request("GET", path)
            res = conn.getresponse()
            return res.status, json.loads(res.read())
        finally:
            conn.close()

    def test_admin_window(self):
        def set_window(seconds):
            conn = HTTPConnection(*self.server.server_address, timeout=3)
            try:
                conn.request("POST", "/admin/unavailable?seconds=" + seconds)
                return conn.getresponse().status
            finally:
                conn.close()

        self.assertEqual(set_window("4"), 404)
        self.server.allow_faults = True
        self.assertEqual(set_window("-1"), 422)
        self.assertEqual(set_window("4"), 200)
        self.assertEqual(self.call()[0], 503)
        self.assertEqual(set_window("0"), 200)
        self.assertEqual(self.call()[0], 200)

    def test_concurrent_and_restart(self):
        with ThreadPoolExecutor(6) as pool:
            replies = list(pool.map(lambda _: self.call(), range(12)))
        self.assertEqual(replies[0][0], 200)
        self.assertTrue(all(r == replies[0] for r in replies))
        self.start(reject=1)
        self.assertEqual(self.call(), replies[0])
        self.assertEqual(self.call("/effects?key=test")[1]["total_effects"], 1)

    def test_decline_persists(self):
        self.start(reject=1)
        result = self.call()
        self.assertEqual(result[1]["status"], "rejected")
        self.start()
        self.assertEqual(self.call(), result)
        self.assertEqual(self.call("/effects")[1]["total_effects"], 0)

    def test_unavailable_then_success(self):
        self.start(unavailable=10)
        self.assertEqual(self.call()[0], 503)
        self.start(error=1)
        self.assertEqual(self.call()[0], 503)
        self.assertEqual(self.call("/effects")[1]["total_effects"], 0)
        self.start()
        self.assertEqual(self.call()[1]["status"], "accepted")

    def test_expired_reservation(self):
        self.data["expires_ms"] = 1
        code, reply = self.call()
        self.assertEqual(code, 200)
        self.assertEqual(reply["reason"], "expired")
        self.assertEqual(self.call("/effects")[1]["total_effects"], 0)

    def test_retry_after_deadline(self):
        self.data["expires_ms"] = int(time.time() * 1000) + 500
        result = self.call()
        self.assertEqual(result[1]["status"], "accepted")
        time.sleep(0.55)
        self.start()
        self.assertEqual(self.call(), result)
        self.assertEqual(self.call("/effects")[1]["total_effects"], 1)

    def test_conflict(self):
        self.assertEqual(self.call()[0], 200)
        self.data["amount_minor"] += 1
        self.assertEqual(self.call()[0], 409)

    def test_validation(self):
        self.assertEqual(self.call("/health")[0], 200)
        self.assertEqual(self.call(key="")[0], 400)
        self.data["amount_minor"] = -1
        self.assertEqual(self.call()[0], 422)
        self.assertEqual(self.call("/effects")[1]["effects"], {})


if __name__ == "__main__":
    unittest.main()
