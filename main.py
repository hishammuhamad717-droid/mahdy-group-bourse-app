"""مشغل سيرفر وبرامج أبلكيشن المهدي جروب للدواجن (سيرفر داخلي + سيرفر خارجي تلقائي)."""
from __future__ import annotations

import argparse
import atexit
import os
import re
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path

import uvicorn

import db

BASE_DIR = Path(__file__).resolve().parent
PORT = int(os.environ.get("MAHDY_BOURSE_PORT", "8810"))
HOST = os.environ.get("MAHDY_BOURSE_HOST", "0.0.0.0")

_tunnel_proc: subprocess.Popen[str] | None = None
_TRYCLOUDFLARE_RE = re.compile(r"https://(?!api\.)[a-zA-Z0-9-]+\.trycloudflare\.com")


def get_lan_ip() -> str:
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("8.8.8.8", 80))
        return s.getsockname()[0]
    except Exception:
        return "127.0.0.1"
    finally:
        s.close()


def wait_for_server(url: str, timeout: float = 15.0) -> bool:
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=1.5) as resp:
                if resp.status == 200:
                    return True
        except Exception:
            time.sleep(0.25)
    return False


def find_cloudflared() -> str | None:
    local_cf = BASE_DIR / "tools" / "cloudflared.exe"
    if local_cf.exists():
        return str(local_cf)
    system_cf = shutil.which("cloudflared")
    if system_cf:
        return system_cf
    return None


def stop_tunnel() -> None:
    global _tunnel_proc
    if _tunnel_proc and _tunnel_proc.poll() is None:
        try:
            _tunnel_proc.terminate()
            _tunnel_proc.wait(timeout=3)
        except Exception:
            try:
                _tunnel_proc.kill()
            except Exception:
                pass
    _tunnel_proc = None


def _start_tunnel_worker(port: int) -> None:
    global _tunnel_proc
    cf_bin = find_cloudflared()
    if not cf_bin:
        print("[EXTERNAL] لم يتم العثور على cloudflared.exe — السيرفر الداخلي يعمل فقط.")
        return

    cmd = [cf_bin, "tunnel", "--url", f"http://127.0.0.1:{port}", "--no-autoupdate"]
    print(f"[EXTERNAL] جاري تشغيل السيرفر الخارجي (HTTPS Tunnel) عبر: {cf_bin}")
    try:
        creationflags = 0x08000000 if os.name == "nt" else 0  # CREATE_NO_WINDOW
        _tunnel_proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            creationflags=creationflags,
        )
        assert _tunnel_proc.stdout is not None
        found_url = ""
        for line in _tunnel_proc.stdout:
            m = _TRYCLOUDFLARE_RE.search(line)
            if m and not found_url:
                found_url = m.group(0)
                db.update_settings({"external_url": found_url})
                print("=" * 60)
                print(f"  [EXTERNAL READY] الرابط الخارجي المباشر (HTTPS):")
                print(f"  للهاتف والويب: {found_url}")
                print(f"  لوحة الإدارة:  {found_url}/admin")
                print("=" * 60)
                sys.stdout.flush()
    except Exception as exc:
        print(f"[EXTERNAL ERROR] تعذر تشغيل السيرفر الخارجي: {exc}")


def start_external_tunnel(port: int) -> None:
    atexit.register(stop_tunnel)
    t = threading.Thread(target=_start_tunnel_worker, args=(port,), daemon=True)
    t.start()


def run_server() -> None:
    uvicorn.run(
        "server:app",
        host=HOST,
        port=PORT,
        log_level="info",
        access_log=False,
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="أبلكيشن المهدي جروب للدواجن")
    parser.add_argument("--server-only", action="store_true", help="تشغيل السيرفر الداخلي والخارجي بدون فتح نافذة")
    parser.add_argument("--no-tunnel", action="store_true", help="إيقاف النفق الخارجي التلقائي")
    parser.add_argument("--mode", choices=["admin", "app"], default="admin", help="فتح لوحة الديسك توب أو واجهة التطبيق")
    args = parser.parse_args()

    db.init_db()
    lan_ip = get_lan_ip()
    print("=" * 60)
    print("  أبلكيشن المهدي جروب للدواجن - السيرفر الداخلي والخارجي")
    print(f"  رابط الشبكة الداخلية (للهاتف): http://{lan_ip}:{PORT}")
    print(f"  لوحة الديسك توب (للإدارة):     http://127.0.0.1:{PORT}/admin")
    print("=" * 60)

    target_url = f"http://127.0.0.1:{PORT}/admin" if args.mode == "admin" else f"http://127.0.0.1:{PORT}/"

    # If our server is already running on this port, reuse it instead of failing with WinError 10048
    already_running = False
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{PORT}/api/health", timeout=1.5) as resp:
            if resp.status == 200 and b"mahdy_group_bourse_app" in resp.read():
                already_running = True
    except Exception:
        already_running = False

    if not args.no_tunnel and not already_running:
        start_external_tunnel(PORT)

    if args.server_only:
        if already_running:
            print(f"[INFO] السيرفر يعمل بالفعل على المنفذ {PORT} — لا حاجة لتشغيل نسخة ثانية.")
            return
        run_server()
        return

    t = None
    if already_running:
        print(f"[INFO] السيرفر يعمل بالفعل على المنفذ {PORT} — جاري فتح نافذة الإدارة مباشرة.")
    else:
        t = threading.Thread(target=run_server, daemon=True)
        t.start()
        wait_for_server(f"http://127.0.0.1:{PORT}/api/health")

    try:
        import webview  # type: ignore

        webview.create_window(
            "أبلكيشن المهدي جروب للدواجن — لوحة الإدارة والأسعار المباشرة",
            target_url,
            width=1360,
            height=860,
            min_size=(960, 620),
        )
        webview.start()
    except Exception:
        webbrowser.open(target_url)
        if t is not None:
            try:
                while t.is_alive():
                    time.sleep(1)
            except KeyboardInterrupt:
                stop_tunnel()
                sys.exit(0)
    finally:
        if not already_running:
            stop_tunnel()


if __name__ == "__main__":
    main()
