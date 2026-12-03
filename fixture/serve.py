"""Serve the local recorder fixture with synthetic JSON endpoints."""

import json
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=Path(__file__).resolve().parent.parent, **kwargs)

    def send_head(self):
        if urlsplit(self.path).path not in {"/fixture/", "/fixture/index.html", "/fixture/diagnostics.html"}:
            self.send_error(404)
            return None
        return super().send_head()

    def log_request(self, code="-", size="-"):
        self.log_message("%s %s %s", self.command, urlsplit(self.path).path, code)

    def do_POST(self):
        route = urlsplit(self.path).path
        if route not in {"/api/orders", "/product/api/custom/v1/users"}:
            self.send_error(404)
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 4096:
                raise ValueError
            payload = json.loads(self.rfile.read(length))
            if not isinstance(payload, dict):
                raise ValueError
        except ValueError:
            self.send_error(400, "Expected a small JSON object")
            return

        fixture_data = {
            "orderId": "DEMO-42",
            "status": "success",
            "count": 2,
            "access_token": "fixture-response-secret",
        }
        if route == "/product/api/custom/v1/users":
            fixture_data = {
                "status": "active",
                "count": 2,
                "users": [{"name": "Demo Alpha"}, {"name": "Demo Beta"}],
                "access_token": "fixture-response-secret",
            }
        response = json.dumps(fixture_data).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(response)))
        self.send_header("X-Request-Id", "fixture-order-0001")
        self.end_headers()
        self.wfile.write(response)


if __name__ == "__main__":
    print("Open http://127.0.0.1:4173/fixture/diagnostics.html", flush=True)
    with ThreadingHTTPServer(("127.0.0.1", 4173), Handler) as server:
        server.serve_forever()
