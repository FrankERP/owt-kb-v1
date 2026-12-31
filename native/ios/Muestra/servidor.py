"""Muestra only, never merged: answers the app's reads with invented data (fixtures.json) on localhost:3000."""
import json, os, sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
here = os.path.dirname(os.path.abspath(__file__))
data = json.load(open(os.path.join(here, "fixtures.json")))
if os.environ.get("REAL"):
    from datos import grow
    grow(data)
if os.environ.get("LARGA"):
    # A real song's length: about seventy lines with their chords.
    for k, v in data.items():
        if k.startswith("/api/app/v1/songs/") and v["s"] == 200:
            for c in v["b"]["song"].get("charts") or []: c["content"] = "\n\n".join([c["content"], c["content"].replace("# ", "# Otra vez ")])
class H(BaseHTTPRequestHandler):
    def answer(self, status, body, kind="application/json"):
        self.send_response(status); self.send_header("content-type", kind); self.send_header("content-length", str(len(body))); self.end_headers(); self.wfile.write(body)
    def do_GET(self):
        p = self.path
        if p.startswith("/img/"):
            f = os.path.join(here, "img", os.path.basename(p.split("?")[0]))
            return self.answer(200, open(f, "rb").read(), "image/jpeg") if os.path.exists(f) else self.answer(404, b"")
        hit = data.get(p) or data.get(p.split("?")[0])
        if hit is None: print("MISS", self.command, p, flush=True); return self.answer(404, b'{"error":"not_found"}')
        self.answer(hit["s"], json.dumps(hit["b"]).encode())
    def other(self):
        n = int(self.headers.get("content-length") or 0); self.rfile.read(n); print("WRITE", self.command, self.path, flush=True); self.answer(200, b"{}")
    do_POST = do_PATCH = do_PUT = do_DELETE = other
    def log_message(self, *a): pass
ThreadingHTTPServer(("127.0.0.1", 3000), H).serve_forever()
