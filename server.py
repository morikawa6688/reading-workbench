"""Local threaded static server with no-cache headers and local file storage API."""
import argparse
import http.server
import json
import os
import re
import signal
import sys
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path
from urllib.parse import urlparse

PORT = 5173
HOST = "127.0.0.1"


def get_static_dir() -> Path:
    if getattr(sys, "frozen", False):
        meipass = getattr(sys, "_MEIPASS", None)
        if meipass:
            return Path(meipass).resolve()
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parent


def get_default_resources_dir(static_dir: Path) -> Path:
    env_dir = os.environ.get("RW_DATA_DIR", "").strip()
    if env_dir:
        return Path(env_dir).expanduser().resolve()
    if getattr(sys, "frozen", False):
        if sys.platform == "darwin":
            return Path.home() / "Library" / "Application Support" / "ReadingWorkbench" / "resources"
        if os.name == "nt":
            local_app_data = os.environ.get("LOCALAPPDATA") or str(Path.home() / "AppData" / "Local")
            return Path(local_app_data) / "ReadingWorkbench" / "resources"
    return static_dir / "resources"


BASE_DIR = get_static_dir()
RESOURCES_DIR = get_default_resources_dir(BASE_DIR)
BOOKS_DIR = RESOURCES_DIR / "books"
FONTS_DIR = RESOURCES_DIR / "fonts"
STATE_FILE = RESOURCES_DIR / "state.json"

STATE_LOCK = threading.Lock()
SAFE_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,120}$")


def configure_resources_dir(resources_dir: Path):
    global RESOURCES_DIR, BOOKS_DIR, FONTS_DIR, STATE_FILE
    RESOURCES_DIR = resources_dir.expanduser().resolve()
    BOOKS_DIR = RESOURCES_DIR / "books"
    FONTS_DIR = RESOURCES_DIR / "fonts"
    STATE_FILE = RESOURCES_DIR / "state.json"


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


def is_workbench_running(host: str, port: int, timeout: float = 0.8) -> bool:
    url = f"http://{host}:{port}/api/storage/health"
    try:
        with urllib.request.urlopen(url, timeout=timeout) as resp:
            if resp.status != 200:
                return False
            data = json.loads(resp.read().decode("utf-8"))
            return bool(data.get("ok"))
    except Exception:
        return False


def open_browser_when_ready(host: str, port: int):
    url = f"http://{host}:{port}"
    for _ in range(50):
        if is_workbench_running(host, port, timeout=0.3):
            webbrowser.open(url)
            return
        time.sleep(0.1)
    webbrowser.open(url)


def main(default_open_browser: bool = False):
    parser = argparse.ArgumentParser(description="Reading Workbench local server")
    parser.add_argument("--host", default=HOST, help="Host to bind (default: 127.0.0.1)")
    parser.add_argument(
        "--port",
        type=int,
        default=int(os.environ.get("RW_PORT", PORT)),
        help=f"Port to bind (default: {PORT})",
    )
    parser.add_argument("--data-dir", default="", help="Override writable resources directory")
    parser.add_argument("--open-browser", action="store_true", help="Open default browser when ready")
    parser.add_argument("--no-browser", action="store_true", help="Do not open browser automatically")
    args = parser.parse_args()

    if args.data_dir:
        configure_resources_dir(Path(args.data_dir))

    open_browser = (default_open_browser or args.open_browser) and not args.no_browser
    url = f"http://{args.host}:{args.port}"

    ensure_storage_dirs()
    try:
        httpd = SingleInstanceServer((args.host, args.port), WorkbenchHandler)
    except OSError as exc:
        if is_workbench_running(args.host, args.port):
            print(f"Reading Workbench is already running at {url}", flush=True)
            if open_browser:
                webbrowser.open(url)
            sys.exit(0)
        print(f"Failed to start server at {url}: {exc}", file=sys.stderr, flush=True)
        sys.exit(1)

    shutdown_event = threading.Event()

    def handle_signal(signum, _frame):
        if not shutdown_event.is_set():
            shutdown_event.set()
            threading.Thread(target=httpd.shutdown, daemon=True).start()

    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            signal.signal(sig, handle_signal)
        except (ValueError, OSError):
            pass

    print(f"Reading Workbench is running at {url}", flush=True)
    print(f"Data folder: {RESOURCES_DIR}", flush=True)
    print("Close this window or press Ctrl+C to stop.", flush=True)

    if open_browser:
        threading.Thread(target=open_browser_when_ready, args=(args.host, args.port), daemon=True).start()

    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()
        print("Server stopped.", flush=True)


if __name__ == "__main__":
    main(default_open_browser=False)
