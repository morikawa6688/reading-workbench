"""Local threaded static server with no-cache headers and local file storage API."""
import http.server
import json
import os
import re
import sys
import threading
from pathlib import Path
from urllib.parse import urlparse

PORT = 5173
HOST = "127.0.0.1"

BASE_DIR = Path(__file__).resolve().parent
RESOURCES_DIR = BASE_DIR / "resources"
BOOKS_DIR = RESOURCES_DIR / "books"
FONTS_DIR = RESOURCES_DIR / "fonts"
STATE_FILE = RESOURCES_DIR / "state.json"

STATE_LOCK = threading.Lock()
SAFE_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,120}$")


def ensure_storage_dirs():
    RESOURCES_DIR.mkdir(parents=True, exist_ok=True)
    BOOKS_DIR.mkdir(parents=True, exist_ok=True)
    FONTS_DIR.mkdir(parents=True, exist_ok=True)


def get_content_dir(item_id: str) -> Path:
    return FONTS_DIR if item_id.startswith("font-") else BOOKS_DIR


def atomic_write_bytes(target: Path, data: bytes):
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_name(f"{target.name}.tmp.{threading.get_ident()}")
    try:
        with open(tmp, "wb") as f:
            f.write(data)
        os.replace(tmp, target)
    finally:
        if tmp.exists():
            try:
                tmp.unlink()
            except OSError:
                pass


class WorkbenchHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(BASE_DIR), **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        super().end_headers()

    def _send_json(self, status: int, payload: dict):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _read_body(self) -> bytes:
        length = int(self.headers.get("Content-Length", "0") or "0")
        if length <= 0:
            return b""
        return self.rfile.read(length)

    def _parse_content_route(self, path: str):
        # /api/storage/content/<id> or /api/storage/content/<id>/<kind>
        prefix = "/api/storage/content/"
        if not path.startswith(prefix):
            return None, None
        rest = path[len(prefix):].strip("/")
        parts = rest.split("/")
        if len(parts) not in (1, 2):
            return None, None
        item_id = parts[0]
        kind = parts[1] if len(parts) == 2 else ""
        if not SAFE_ID_RE.fullmatch(item_id):
            return None, None
        return item_id, kind

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path

        if path == "/api/storage/health":
            ensure_storage_dirs()
            self._send_json(200, {"ok": True, "resourcesDir": str(RESOURCES_DIR)})
            return

        if path == "/api/storage/state":
            ensure_storage_dirs()
            with STATE_LOCK:
                if not STATE_FILE.exists():
                    self._send_json(200, {"exists": False, "state": None})
                    return
                try:
                    raw = STATE_FILE.read_text(encoding="utf-8")
                    data = json.loads(raw)
                    self._send_json(200, {"exists": True, "state": data})
                except Exception as exc:
                    self._send_json(500, {"error": f"Failed to read state.json: {exc}"})
            return

        if path.startswith("/api/storage/content/"):
            ensure_storage_dirs()
            item_id, kind = self._parse_content_route(path)
            if not item_id or kind not in ("meta", "bin"):
                self._send_json(400, {"error": "Invalid content path"})
                return
            folder = get_content_dir(item_id)
            target = folder / (f"{item_id}.json" if kind == "meta" else f"{item_id}.bin")
            if not target.exists():
                self._send_json(404, {"exists": False})
                return
            if kind == "meta":
                try:
                    raw = target.read_bytes()
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json; charset=utf-8")
                    self.send_header("Content-Length", str(len(raw)))
                    self.end_headers()
                    self.wfile.write(raw)
                except Exception as exc:
                    self._send_json(500, {"error": str(exc)})
            else:
                try:
                    size = target.stat().st_size
                    self.send_response(200)
                    self.send_header("Content-Type", "application/octet-stream")
                    self.send_header("Content-Length", str(size))
                    self.end_headers()
                    with open(target, "rb") as f:
                        while True:
                            chunk = f.read(65536)
                            if not chunk:
                                break
                            self.wfile.write(chunk)
                except Exception as exc:
                    self._send_json(500, {"error": str(exc)})
            return

        super().do_GET()

    def do_PUT(self):
        parsed = urlparse(self.path)
        path = parsed.path

        if path == "/api/storage/state":
            ensure_storage_dirs()
            try:
                body = self._read_body()
                # Validate JSON before writing
                data = json.loads(body.decode("utf-8"))
                formatted = json.dumps(data, ensure_ascii=False, indent=2).encode("utf-8")
                with STATE_LOCK:
                    atomic_write_bytes(STATE_FILE, formatted)
                self._send_json(200, {"ok": True})
            except Exception as exc:
                self._send_json(400, {"error": f"Failed to write state.json: {exc}"})
            return

        if path.startswith("/api/storage/content/"):
            ensure_storage_dirs()
            item_id, kind = self._parse_content_route(path)
            if not item_id or kind not in ("meta", "bin"):
                self._send_json(400, {"error": "Invalid content path"})
                return
            folder = get_content_dir(item_id)
            target = folder / (f"{item_id}.json" if kind == "meta" else f"{item_id}.bin")
            try:
                body = self._read_body()
                if kind == "meta":
                    # Validate JSON
                    json.loads(body.decode("utf-8"))
                atomic_write_bytes(target, body)
                self._send_json(200, {"ok": True})
            except Exception as exc:
                self._send_json(400, {"error": f"Failed to write content: {exc}"})
            return

        self._send_json(404, {"error": "Not found"})

    def do_DELETE(self):
        parsed = urlparse(self.path)
        path = parsed.path

        if path.startswith("/api/storage/content/"):
            ensure_storage_dirs()
            item_id, kind = self._parse_content_route(path)
            if not item_id or kind != "":
                self._send_json(400, {"error": "Invalid content path"})
                return
            for folder in (BOOKS_DIR, FONTS_DIR):
                for ext in (".json", ".bin"):
                    target = folder / f"{item_id}{ext}"
                    if target.exists():
                        try:
                            target.unlink()
                        except OSError:
                            pass
            self._send_json(200, {"ok": True})
            return

        self._send_json(404, {"error": "Not found"})


class SingleInstanceServer(http.server.ThreadingHTTPServer):
    allow_reuse_address = False
    daemon_threads = True


if __name__ == "__main__":
    ensure_storage_dirs()
    try:
        httpd = SingleInstanceServer((HOST, PORT), WorkbenchHandler)
    except OSError:
        print(f"Server is already running at http://{HOST}:{PORT}", flush=True)
        sys.exit(0)
    print(f"Serving at http://{HOST}:{PORT} (threaded, no-cache, resources={RESOURCES_DIR})", flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()
