"""Zero-dependency static SPA server for the department container (port 3000)."""

from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path


DIST = Path(__file__).resolve().parent.parent / "frontend" / "dist"


class SPAHandler(SimpleHTTPRequestHandler):
    def do_GET(self):
        path = self.path.split("?", 1)[0].split("#", 1)[0]
        target = (DIST / path.lstrip("/")).resolve()
        # Fall back to index.html for client-side routes outside /api.
        if (
            not path.startswith("/api/")
            and DIST in target.parents
            and not target.is_file()
        ):
            self.path = "/index.html"
        return super().do_GET()

    def end_headers(self):
        clean_path = self.path.split("?", 1)[0]
        if clean_path == "/sw.js":
            self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()


def main():
    if not (DIST / "index.html").is_file():
        raise SystemExit(f"找不到 {DIST / 'index.html'}，請先確認 frontend/dist 已建置。")
    port = int(os.getenv("FRONTEND_PORT", "3000"))
    host = os.getenv("FRONTEND_BIND", "0.0.0.0")
    handler = partial(SPAHandler, directory=str(DIST))
    server = ThreadingHTTPServer((host, port), handler)
    print(f"Serving {DIST} on http://{host}:{port}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
