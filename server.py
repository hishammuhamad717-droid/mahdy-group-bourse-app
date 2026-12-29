"""سيرفر FastAPI المباشر لتطبيق أبلكيشن المهدي جروب للدواجن ولوحة الديسك توب."""
from __future__ import annotations

import asyncio
import io
import json
import os
import socket
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill

import db

BASE_DIR = Path(__file__).resolve().parent
WEB_DIR = BASE_DIR / "web"
ASSETS_DIR = BASE_DIR / "assets"
LOCATIONS_FILE = ASSETS_DIR / "egypt_locations.json"

db.init_db()

app = FastAPI(title="أبلكيشن المهدي جروب للدواجن", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def get_lan_ip() -> str:
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("8.8.8.8", 80))
        return s.getsockname()[0]
    except Exception:
        return "127.0.0.1"
    finally:
        s.close()


def detect_source(request: Request, explicit: str = "") -> str:
    exp = (explicit or "").strip().lower()
    if exp in ("android", "mobile", "web", "desktop"):
        return exp
    ua = (request.headers.get("user-agent") or "").lower()
    if "mahdyandroidapp" in ua or "; wv" in ua:
        return "android"
    if any(k in ua for k in ("android", "iphone", "ipad", "ipod", "mobile")):
        return "mobile"
    return "web"


class ConnectionHub:
    def __init__(self) -> None:
        self.public_clients: set[WebSocket] = set()
        self.admin_clients: set[WebSocket] = set()

    async def connect_public(self, ws: WebSocket) -> None:
        await ws.accept()
        self.public_clients.add(ws)

    async def connect_admin(self, ws: WebSocket) -> None:
        await ws.accept()
        self.admin_clients.add(ws)

    def disconnect(self, ws: WebSocket) -> None:
        self.public_clients.discard(ws)
        self.admin_clients.discard(ws)

    async def broadcast_public(self, message: dict[str, Any]) -> None:
        dead: list[WebSocket] = []
        raw = json.dumps(message, ensure_ascii=False)
        for ws in list(self.public_clients):
            try:
                await ws.send_text(raw)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.public_clients.discard(ws)

    async def broadcast_admin(self, message: dict[str, Any]) -> None:
        dead: list[WebSocket] = []
        raw = json.dumps(message, ensure_ascii=False)
        for ws in list(self.admin_clients):
            try:
                await ws.send_text(raw)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.admin_clients.discard(ws)

    async def broadcast_all(self, message: dict[str, Any]) -> None:
        await asyncio.gather(
            self.broadcast_public(message),
            self.broadcast_admin(message),
            return_exceptions=True,
        )


hub = ConnectionHub()

_LOCATIONS_CACHE: dict[str, Any] | None = None


def load_locations() -> dict[str, Any]:
    global _LOCATIONS_CACHE
    if _LOCATIONS_CACHE is None:
        if LOCATIONS_FILE.exists():
            with open(LOCATIONS_FILE, "r", encoding="utf-8") as f:
                _LOCATIONS_CACHE = json.load(f)
        else:
            _LOCATIONS_CACHE = {}
    return _LOCATIONS_CACHE


# ----------------------- Health & Bootstrap -----------------------

@app.get("/api/health")
async def health() -> dict[str, Any]:
    port = int(os.environ.get("MAHDY_BOURSE_PORT", "8810"))
    lan_ip = get_lan_ip()
    settings = db.get_settings()
    return {
        "status": "ok",
        "app": "mahdy_group_bourse_app",
        "port": port,
        "lan_ip": lan_ip,
        "lan_url": f"http://{lan_ip}:{port}",
        "admin_url": f"http://{lan_ip}:{port}/admin",
        "external_url": settings.get("external_url", ""),
        "connected_public": len(hub.public_clients),
        "connected_admin": len(hub.admin_clients),
    }


@app.get("/api/bootstrap")
async def bootstrap(device_id: str = Query(default="")) -> dict[str, Any]:
    settings = db.get_settings()
    prices = db.list_price_items()
    public_notifs = db.list_notifications("public", limit=20)
    my_reg = db.find_existing_registration(device_id=device_id) if device_id else None
    port = int(os.environ.get("MAHDY_BOURSE_PORT", "8810"))
    lan_ip = get_lan_ip()
    return {
        "settings": settings,
        "prices": prices,
        "notifications": public_notifs,
        "my_registration": my_reg,
        "server": {
            "lan_ip": lan_ip,
            "port": port,
            "lan_url": f"http://{lan_ip}:{port}",
            "external_url": settings.get("external_url", ""),
        },
    }


@app.get("/api/locations")
async def get_locations() -> dict[str, Any]:
    return load_locations()


# ----------------------- Prices -----------------------

@app.get("/api/prices")
async def get_prices() -> dict[str, Any]:
    return {
        "settings": db.get_settings(),
        "prices": db.list_price_items(),
    }


@app.post("/api/prices/announce")
async def announce_prices(request: Request) -> dict[str, Any]:
    body = await request.json()
    items = body.get("prices") or db.list_price_items()
    result = db.save_prices_and_log(
        items=items,
        event_type="announce",
        bulletin_date=body.get("bulletin_date"),
        disclaimer_text=body.get("disclaimer_text"),
        custom_note=body.get("note"),
    )
    event_msg = {
        "type": "price_event",
        "event_type": "announce",
        "notification": result["notification"],
        "prices": result["prices"],
        "bulletin_date": result["bulletin_date"],
        "diffs": result["diffs"],
        "settings": db.get_settings(),
    }
    await hub.broadcast_all(event_msg)
    return {"ok": True, **result}


@app.post("/api/prices/update")
async def update_prices(request: Request) -> dict[str, Any]:
    body = await request.json()
    items = body.get("prices") or []
    if not items:
        raise HTTPException(status_code=400, detail="قائمة الأسعار فارغة")
    result = db.save_prices_and_log(
        items=items,
        event_type="update",
        bulletin_date=body.get("bulletin_date"),
        disclaimer_text=body.get("disclaimer_text"),
        custom_note=body.get("note"),
    )
    event_msg = {
        "type": "price_event",
        "event_type": "update",
        "notification": result["notification"],
        "prices": result["prices"],
        "bulletin_date": result["bulletin_date"],
        "diffs": result["diffs"],
        "settings": db.get_settings(),
    }
    await hub.broadcast_all(event_msg)
    return {"ok": True, **result}


@app.get("/api/prices/history")
async def get_price_history(limit: int = Query(default=100, ge=1, le=500)) -> dict[str, Any]:
    return {"history": db.list_price_history(limit=limit)}


# ----------------------- Registrations -----------------------

def _validate_reg_payload(body: dict[str, Any]) -> None:
    required = [
        ("title", "الرجاء اختيار اللقب المستحب"),
        ("full_name", "الرجاء كتابة الاسم بالكامل"),
        ("whatsapp", "الرجاء إضافة رقم التليفون (واتساب)"),
        ("facility_name", "الرجاء إضافة اسم المنشأة / الشركة / المكتب / المزرعة"),
        ("category", "الرجاء اختيار التصنيف"),
        ("gov", "الرجاء اختيار المحافظة"),
        ("center", "الرجاء اختيار المركز / المدينة"),
        ("address", "الرجاء كتابة العنوان بالكامل"),
    ]
    for key, msg in required:
        if not str(body.get(key) or "").strip():
            raise HTTPException(status_code=400, detail=msg)


@app.get("/api/registrations/my")
async def get_my_registration(
    device_id: str = Query(default=""),
    whatsapp: str = Query(default=""),
) -> dict[str, Any]:
    if not device_id and not whatsapp:
        return {"registration": None, "settings": db.get_settings()}
    reg = db.find_existing_registration(device_id=device_id, whatsapp=whatsapp)
    return {"registration": reg, "settings": db.get_settings()}


@app.get("/api/registrations")
async def list_registrations_api(
    deleted: bool = Query(default=False),
    search: str = Query(default=""),
    gov: str = Query(default=""),
    center: str = Query(default=""),
    category: str = Query(default=""),
    source: str = Query(default=""),
) -> dict[str, Any]:
    rows = db.list_registrations(
        only_deleted=deleted,
        search=search.strip(),
        gov=gov.strip(),
        center=center.strip(),
        category=category.strip(),
        source=source.strip(),
    )
    return {"registrations": rows, "count": len(rows)}


@app.post("/api/registrations")
async def create_registration_api(request: Request) -> dict[str, Any]:
    body = await request.json()
    _validate_reg_payload(body)

    settings = db.get_settings()
    source = detect_source(request, str(body.get("source") or ""))
    device_id = str(body.get("device_id") or "").strip()
    whatsapp = str(body.get("whatsapp") or "").strip()

    # Enforce one-time registration rule for non-desktop submissions
    if source != "desktop" and settings.get("one_time_registration_only"):
        existing = db.find_existing_registration(device_id=device_id, whatsapp=whatsapp)
        if existing:
            msg = (
                "تم تسجيل بياناتك مسبقاً — الإدارة فعّلت التسجيل لمرة واحدة فقط. "
                + (
                    "يمكنك تعديل بياناتك المسجلة من زر «تعديل بياناتي»."
                    if settings.get("allow_customer_edit")
                    else "التعديل متوقف حالياً من الإدارة."
                )
            )
            raise HTTPException(
                status_code=409,
                detail={"message": msg, "existing_id": existing["id"], "allow_edit": settings.get("allow_customer_edit")},
            )

    reg = db.create_registration(
        payload=body,
        source=source,
        user_agent=request.headers.get("user-agent") or "",
    )

    source_ar = {"android": "تطبيق أندرويد", "mobile": "هاتف", "web": "ويب", "desktop": "ديسك توب"}.get(source, source)
    notif = db.create_notification(
        audience="admin",
        event_type="customer_new",
        title=f"👤 تم إضافة عميل جديد ({source_ar})",
        body=f"{reg['title']} {reg['full_name']} — {reg['facility_name']} | {reg['gov']} - {reg['center']} | {reg['whatsapp']}",
        payload={"registration_id": reg["id"], "source": source, "gov": reg["gov"], "center": reg["center"]},
    )
    await hub.broadcast_admin(
        {
            "type": "customer_event",
            "event_type": "customer_new",
            "notification": notif,
            "registration": reg,
            "reports": db.build_reports(),
        }
    )
    return {"ok": True, "registration": reg, "message": "تم تسجيل وحفظ بياناتك بنجاح!"}


@app.put("/api/registrations/{reg_id}")
async def update_registration_api(reg_id: int, request: Request) -> dict[str, Any]:
    body = await request.json()
    existing = db.get_registration_by_id(reg_id)
    if not existing:
        raise HTTPException(status_code=404, detail="السجل غير موجود")

    settings = db.get_settings()
    is_admin = request.headers.get("x-mahdy-admin") == "1"
    if not is_admin:
        if not settings.get("allow_customer_edit"):
            raise HTTPException(status_code=403, detail="عفواً، صلاحية تعديل البيانات مغلقة حالياً من الإدارة.")
        req_device = str(body.get("device_id") or "").strip()
        req_phone = db.normalize_phone(body.get("whatsapp") or "")
        if existing["device_id"] and req_device and existing["device_id"] != req_device:
            if not req_phone or req_phone != existing["whatsapp_norm"]:
                raise HTTPException(status_code=403, detail="لا يمكنك تعديل بيانات عميل آخر.")

    _validate_reg_payload(body)
    updated = db.update_registration(reg_id, body)
    if not is_admin and updated:
        notif = db.create_notification(
            audience="admin",
            event_type="customer_edit",
            title="✏️ تم تعديل بيانات عميل",
            body=f"{updated['title']} {updated['full_name']} — {updated['facility_name']} | {updated['gov']} - {updated['center']}",
            payload={"registration_id": updated["id"], "source": updated["source"]},
        )
        await hub.broadcast_admin(
            {
                "type": "customer_event",
                "event_type": "customer_edit",
                "notification": notif,
                "registration": updated,
                "reports": db.build_reports(),
            }
        )
    elif updated:
        await hub.broadcast_admin(
            {
                "type": "customer_refresh",
                "registration": updated,
                "reports": db.build_reports(),
            }
        )
    return {"ok": True, "registration": updated, "message": "تم تعديل وحفظ البيانات بنجاح!"}


@app.delete("/api/registrations/{reg_id}")
async def soft_delete_api(reg_id: int) -> dict[str, Any]:
    if not db.soft_delete_registration(reg_id):
        raise HTTPException(status_code=404, detail="السجل غير موجود")
    await hub.broadcast_admin({"type": "customer_refresh", "reports": db.build_reports()})
    return {"ok": True}


@app.post("/api/registrations/{reg_id}/restore")
async def restore_api(reg_id: int) -> dict[str, Any]:
    if not db.restore_registration(reg_id):
        raise HTTPException(status_code=404, detail="السجل غير موجود")
    await hub.broadcast_admin({"type": "customer_refresh", "reports": db.build_reports()})
    return {"ok": True}


@app.delete("/api/registrations/{reg_id}/permanent")
async def permanent_delete_api(reg_id: int) -> dict[str, Any]:
    if not db.permanent_delete_registration(reg_id):
        raise HTTPException(status_code=404, detail="السجل غير موجود")
    await hub.broadcast_admin({"type": "customer_refresh", "reports": db.build_reports()})
    return {"ok": True}


@app.post("/api/registrations/empty-trash")
async def empty_trash_api() -> dict[str, Any]:
    removed = db.empty_trash()
    await hub.broadcast_admin({"type": "customer_refresh", "reports": db.build_reports()})
    return {"ok": True, "removed": removed}


@app.get("/api/registrations/export")
async def export_registrations_excel() -> Response:
    rows = db.list_registrations(only_deleted=False)
    wb = Workbook()
    ws = wb.active
    ws.title = "بيانات العملاء"
    ws.sheet_view.rightToLeft = True

    headers = [
        "م",
        "المصدر",
        "اللقب",
        "الاسم بالكامل",
        "واتساب",
        "هاتف آخر",
        "اسم المنشأة",
        "التصنيف",
        "الفئة الوظيفية",
        "التفاصيل الإضافية",
        "المحافظة",
        "المركز / المدينة",
        "القرية / المنطقة",
        "العنوان بالكامل",
        "ملاحظات",
        "تاريخ التسجيل",
        "آخر تعديل",
        "معرّف الجهاز",
    ]
    ws.append(headers)

    header_fill = PatternFill(start_color="1B3B17", end_color="1B3B17", fill_type="solid")
    header_font = Font(bold=True, color="FFFFFF", size=11)
    for col_idx in range(1, len(headers) + 1):
        cell = ws.cell(row=1, column=col_idx)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="center", vertical="center")

    source_map = {"android": "أندرويد", "mobile": "هاتف", "web": "ويب", "desktop": "ديسك توب"}
    for i, r in enumerate(rows, start=1):
        ws.append([
            i,
            source_map.get(r["source"], r["source"]),
            r["title"],
            r["full_name"],
            r["whatsapp"],
            r["phone2"],
            r["facility_name"],
            r["category"],
            r["job_title"],
            " | ".join(r.get("extra_details") or []),
            r["gov"],
            r["center"],
            r["village"],
            r["address"],
            r["notes"],
            r["created_at"],
            r["updated_at"],
            r["device_id"],
        ])

    for col in ws.columns:
        max_len = max((len(str(c.value or "")) for c in col), default=10)
        ws.column_dimensions[col[0].column_letter].width = min(max(max_len + 4, 12), 45)

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return Response(
        content=buf.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="mahdy_group_customers.xlsx"'},
    )


# ----------------------- Settings & Reports -----------------------

@app.get("/api/settings")
async def get_settings_api() -> dict[str, Any]:
    return {"settings": db.get_settings()}


@app.put("/api/settings")
async def update_settings_api(request: Request) -> dict[str, Any]:
    body = await request.json()
    settings = db.update_settings(body)
    await hub.broadcast_all({"type": "settings_updated", "settings": settings})
    return {"ok": True, "settings": settings}


@app.get("/api/reports")
async def get_reports_api() -> dict[str, Any]:
    return db.build_reports()


# ----------------------- Notifications -----------------------

@app.get("/api/notifications/{audience}")
async def get_notifications_api(audience: str, limit: int = Query(default=50)) -> dict[str, Any]:
    if audience not in ("public", "admin"):
        raise HTTPException(status_code=400, detail="نوع إشعارات غير صالح")
    return {"notifications": db.list_notifications(audience, limit=limit)}


@app.post("/api/notifications/{audience}/read")
async def mark_read_api(audience: str) -> dict[str, Any]:
    if audience not in ("public", "admin"):
        raise HTTPException(status_code=400, detail="نوع إشعارات غير صالح")
    return {"ok": True, "marked": db.mark_notifications_read(audience)}


# ----------------------- WebSockets -----------------------

@app.websocket("/ws/public")
async def ws_public(ws: WebSocket) -> None:
    await hub.connect_public(ws)
    try:
        await ws.send_text(
            json.dumps(
                {
                    "type": "connected",
                    "role": "public",
                    "settings": db.get_settings(),
                    "prices": db.list_price_items(),
                },
                ensure_ascii=False,
            )
        )
        while True:
            msg = await ws.receive_text()
            if msg == "ping":
                await ws.send_text("pong")
    except WebSocketDisconnect:
        hub.disconnect(ws)
    except Exception:
        hub.disconnect(ws)


@app.websocket("/ws/admin")
async def ws_admin(ws: WebSocket) -> None:
    await hub.connect_admin(ws)
    try:
        await ws.send_text(
            json.dumps(
                {
                    "type": "connected",
                    "role": "admin",
                    "reports": db.build_reports(),
                    "settings": db.get_settings(),
                    "prices": db.list_price_items(),
                },
                ensure_ascii=False,
            )
        )
        while True:
            msg = await ws.receive_text()
            if msg == "ping":
                await ws.send_text("pong")
    except WebSocketDisconnect:
        hub.disconnect(ws)
    except Exception:
        hub.disconnect(ws)


# ----------------------- Pages & Static -----------------------

@app.get("/")
async def index_page() -> FileResponse:
    return FileResponse(WEB_DIR / "index.html")


@app.get("/admin")
async def admin_page() -> FileResponse:
    return FileResponse(WEB_DIR / "admin.html")


@app.get("/sw.js")
async def sw_file() -> FileResponse:
    return FileResponse(
        WEB_DIR / "sw.js",
        media_type="application/javascript",
        headers={"Service-Worker-Allowed": "/"},
    )


@app.get("/manifest.webmanifest")
async def manifest_file() -> FileResponse:
    return FileResponse(WEB_DIR / "manifest.webmanifest", media_type="application/manifest+json")


if WEB_DIR.exists():
    app.mount("/web", StaticFiles(directory=str(WEB_DIR)), name="web")
if ASSETS_DIR.exists():
    app.mount("/assets", StaticFiles(directory=str(ASSETS_DIR)), name="assets")
