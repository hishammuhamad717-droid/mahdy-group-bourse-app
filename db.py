"""قاعدة بيانات SQLite لتطبيق وبورصة المهدي جروب للدواجن."""
from __future__ import annotations

import json
import os
import re
import sqlite3
from datetime import datetime
from pathlib import Path
from typing import Any

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
DATA_DIR.mkdir(parents=True, exist_ok=True)
DB_PATH = Path(os.environ.get("MAHDY_BOURSE_DB", str(DATA_DIR / "mahdy_bourse.db")))


def now_iso() -> str:
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def today_ar_label() -> str:
    days = {
        0: "الاثنين",
        1: "الثلاثاء",
        2: "الأربعاء",
        3: "الخميس",
        4: "الجمعة",
        5: "السبت",
        6: "الأحد",
    }
    now = datetime.now()
    return f"{days[now.weekday()]} {now.strftime('%Y/%m/%d')}"


def normalize_phone(raw: str | None) -> str:
    if not raw:
        return ""
    arabic_digits = str.maketrans("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹", "01234567890123456789")
    digits = re.sub(r"\D+", "", str(raw).translate(arabic_digits))
    if digits.startswith("20") and len(digits) == 12:
        digits = "0" + digits[2:]
    return digits


def get_conn() -> sqlite3.Connection:
    conn = sqlite3.connect(str(DB_PATH), timeout=20.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    return conn


DEFAULT_SETTINGS: dict[str, str] = {
    "app_title": "بورصة المهدي جروب للدواجن",
    "bulletin_date": today_ar_label(),
    "disclaimer_text": "سعر المهدي جروب للدواجن سعر استرشادي",
    "form_heading": "سجل بياناتك ليصلك كل ما هو جديد في صناعة الدواجن",
    "one_time_registration_only": "1",
    "allow_customer_edit": "1",
    "external_url": "",
    "admin_pin": os.environ.get("MAHDY_ADMIN_PIN", "1234"),
    "last_price_event_type": "",
    "last_price_event_at": "",
}

DEFAULT_PRICE_ITEMS: list[tuple[str, str, str, str, str, int]] = [
    # (item_key, group_key, group_label, label, value, sort_order)
    ("mahdy_ardi", "mahdy", "المهدي جروب للدواجن", "أرضي", "79", 1),
    ("mahdy_wasaly", "mahdy", "المهدي جروب للدواجن", "وصالي", "81", 2),
    ("market_ardi", "market", "سعر السوق", "أرضي", "78", 3),
    ("market_wasaly", "market", "سعر السوق", "وصالي", "80", 4),
    ("meat_moalan", "meat", "سعر اللحم", "معلن", "96", 5),
    ("meat_tanfez", "meat", "سعر اللحم", "تنفيذ", "94", 6),
]


def init_db() -> None:
    conn = get_conn()
    try:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL DEFAULT ''
            );

            CREATE TABLE IF NOT EXISTS price_items (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                item_key TEXT UNIQUE NOT NULL,
                group_key TEXT NOT NULL,
                group_label TEXT NOT NULL,
                label TEXT NOT NULL,
                value TEXT NOT NULL DEFAULT '',
                unit TEXT NOT NULL DEFAULT 'ج.م',
                sort_order INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS price_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                event_type TEXT NOT NULL, -- 'announce' | 'update'
                title TEXT NOT NULL,
                message TEXT NOT NULL,
                diff_json TEXT NOT NULL DEFAULT '[]',
                snapshot_json TEXT NOT NULL DEFAULT '[]',
                bulletin_date TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS registrations (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                device_id TEXT NOT NULL DEFAULT '',
                source TEXT NOT NULL DEFAULT 'web', -- 'mobile' | 'web' | 'desktop' | 'android'
                user_agent TEXT NOT NULL DEFAULT '',
                title TEXT NOT NULL DEFAULT '',
                full_name TEXT NOT NULL,
                whatsapp TEXT NOT NULL,
                whatsapp_norm TEXT NOT NULL,
                phone2 TEXT NOT NULL DEFAULT '',
                facility_name TEXT NOT NULL,
                category TEXT NOT NULL,
                job_title TEXT NOT NULL DEFAULT '',
                extra_details_json TEXT NOT NULL DEFAULT '[]',
                extra_state_json TEXT NOT NULL DEFAULT '{}',
                gov TEXT NOT NULL,
                center TEXT NOT NULL,
                village TEXT NOT NULL DEFAULT '',
                address TEXT NOT NULL,
                notes TEXT NOT NULL DEFAULT '',
                is_deleted INTEGER NOT NULL DEFAULT 0,
                deleted_at TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_reg_deleted ON registrations(is_deleted);
            CREATE INDEX IF NOT EXISTS idx_reg_device ON registrations(device_id);
            CREATE INDEX IF NOT EXISTS idx_reg_whatsapp ON registrations(whatsapp_norm);
            CREATE INDEX IF NOT EXISTS idx_reg_gov ON registrations(gov);

            CREATE TABLE IF NOT EXISTS notifications (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                audience TEXT NOT NULL, -- 'public' | 'admin'
                event_type TEXT NOT NULL, -- 'price_announce' | 'price_update' | 'customer_new' | 'customer_edit'
                title TEXT NOT NULL,
                body TEXT NOT NULL,
                payload_json TEXT NOT NULL DEFAULT '{}',
                is_read INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_notif_audience ON notifications(audience, id DESC);
            """
        )

        # Seed default settings
        for k, v in DEFAULT_SETTINGS.items():
            conn.execute(
                "INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)", (k, v)
            )

        # Seed default prices only if table is empty
        cnt = conn.execute("SELECT COUNT(*) FROM price_items").fetchone()[0]
        if cnt == 0:
            ts = now_iso()
            for item_key, group_key, group_label, label, value, sort_order in DEFAULT_PRICE_ITEMS:
                conn.execute(
                    """
                    INSERT INTO price_items
                    (item_key, group_key, group_label, label, value, unit, sort_order, updated_at)
                    VALUES (?, ?, ?, ?, ?, 'ج.م', ?, ?)
                    """,
                    (item_key, group_key, group_label, label, value, sort_order, ts),
                )
        conn.commit()
    finally:
        conn.close()


# ----------------------- Settings -----------------------

def get_settings() -> dict[str, Any]:
    conn = get_conn()
    try:
        rows = conn.execute("SELECT key, value FROM settings").fetchall()
        data = {r["key"]: r["value"] for r in rows}
        return {
            "app_title": data.get("app_title", DEFAULT_SETTINGS["app_title"]),
            "bulletin_date": data.get("bulletin_date", today_ar_label()),
            "disclaimer_text": data.get("disclaimer_text", DEFAULT_SETTINGS["disclaimer_text"]),
            "form_heading": data.get("form_heading", DEFAULT_SETTINGS["form_heading"]),
            "one_time_registration_only": data.get("one_time_registration_only", "1") == "1",
            "allow_customer_edit": data.get("allow_customer_edit", "1") == "1",
            "external_url": data.get("external_url", ""),
            "last_price_event_type": data.get("last_price_event_type", ""),
            "last_price_event_at": data.get("last_price_event_at", ""),
        }
    finally:
        conn.close()


def get_admin_pin() -> str:
    conn = get_conn()
    try:
        row = conn.execute("SELECT value FROM settings WHERE key='admin_pin'").fetchone()
        return row["value"] if row and row["value"] else "1234"
    finally:
        conn.close()


def update_settings(updates: dict[str, Any]) -> dict[str, Any]:
    allowed = {
        "app_title",
        "bulletin_date",
        "disclaimer_text",
        "form_heading",
        "one_time_registration_only",
        "allow_customer_edit",
        "external_url",
        "admin_pin",
        "last_price_event_type",
        "last_price_event_at",
    }
    conn = get_conn()
    try:
        for k, v in updates.items():
            if k not in allowed or v is None:
                continue
            if k in ("one_time_registration_only", "allow_customer_edit"):
                val = "1" if bool(v) and str(v).lower() not in ("0", "false", "no") else "0"
            else:
                val = str(v).strip()
            conn.execute(
                "INSERT INTO settings (key, value) VALUES (?, ?) "
                "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                (k, val),
            )
        conn.commit()
    finally:
        conn.close()
    return get_settings()


# ----------------------- Prices -----------------------

def list_price_items() -> list[dict[str, Any]]:
    conn = get_conn()
    try:
        rows = conn.execute(
            "SELECT * FROM price_items ORDER BY sort_order ASC, id ASC"
        ).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


def save_prices_and_log(
    items: list[dict[str, Any]],
    event_type: str,  # 'announce' | 'update'
    bulletin_date: str | None = None,
    disclaimer_text: str | None = None,
    custom_note: str | None = None,
) -> dict[str, Any]:
    """Saves prices and records either a fresh announcement or an edit diff."""
    event_type = "announce" if event_type == "announce" else "update"
    ts = now_iso()
    conn = get_conn()
    try:
        old_rows = {
            r["item_key"]: dict(r)
            for r in conn.execute("SELECT * FROM price_items").fetchall()
        }

        diffs: list[dict[str, Any]] = []
        seen_keys: set[str] = set()

        for idx, raw in enumerate(items, start=1):
            item_key = str(raw.get("item_key") or "").strip()
            if not item_key:
                item_key = f"custom_{idx}_{int(datetime.now().timestamp() * 1000)}"
            seen_keys.add(item_key)
            group_key = str(raw.get("group_key") or "custom").strip()
            group_label = str(raw.get("group_label") or "أسعار إضافية").strip()
            label = str(raw.get("label") or "سعر").strip()
            value = str(raw.get("value") if raw.get("value") is not None else "").strip()
            unit = str(raw.get("unit") or "ج.م").strip()
            sort_order = int(raw.get("sort_order") or idx)

            old = old_rows.get(item_key)
            if old:
                if (
                    str(old["value"]) != value
                    or str(old["label"]) != label
                    or str(old["group_label"]) != group_label
                ):
                    diffs.append(
                        {
                            "item_key": item_key,
                            "group_label": group_label,
                            "label": label,
                            "old_value": str(old["value"]),
                            "new_value": value,
                            "unit": unit,
                            "change": "modified",
                        }
                    )
                conn.execute(
                    """
                    UPDATE price_items
                    SET group_key=?, group_label=?, label=?, value=?, unit=?, sort_order=?, updated_at=?
                    WHERE item_key=?
                    """,
                    (group_key, group_label, label, value, unit, sort_order, ts, item_key),
                )
            else:
                diffs.append(
                    {
                        "item_key": item_key,
                        "group_label": group_label,
                        "label": label,
                        "old_value": "",
                        "new_value": value,
                        "unit": unit,
                        "change": "added",
                    }
                )
                conn.execute(
                    """
                    INSERT INTO price_items
                    (item_key, group_key, group_label, label, value, unit, sort_order, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (item_key, group_key, group_label, label, value, unit, sort_order, ts),
                )

        # Removed items (only if caller passed full list)
        if items:
            for old_key, old_row in old_rows.items():
                if old_key not in seen_keys:
                    diffs.append(
                        {
                            "item_key": old_key,
                            "group_label": old_row["group_label"],
                            "label": old_row["label"],
                            "old_value": str(old_row["value"]),
                            "new_value": "",
                            "unit": old_row["unit"],
                            "change": "removed",
                        }
                    )
                    conn.execute("DELETE FROM price_items WHERE item_key=?", (old_key,))

        final_bdate = (bulletin_date or "").strip()
        if final_bdate:
            conn.execute(
                "INSERT INTO settings (key, value) VALUES ('bulletin_date', ?) "
                "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                (final_bdate,),
            )
        else:
            row = conn.execute(
                "SELECT value FROM settings WHERE key='bulletin_date'"
            ).fetchone()
            final_bdate = row["value"] if row else today_ar_label()

        if disclaimer_text is not None:
            conn.execute(
                "INSERT INTO settings (key, value) VALUES ('disclaimer_text', ?) "
                "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                (disclaimer_text.strip(),),
            )

        conn.execute(
            "INSERT INTO settings (key, value) VALUES ('last_price_event_type', ?) "
            "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            (event_type,),
        )
        conn.execute(
            "INSERT INTO settings (key, value) VALUES ('last_price_event_at', ?) "
            "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            (ts,),
        )

        snapshot = [
            dict(r)
            for r in conn.execute(
                "SELECT * FROM price_items ORDER BY sort_order ASC, id ASC"
            ).fetchall()
        ]

        # Build distinct Arabic notification messages
        if event_type == "announce":
            title = "📢 تم الإعلان عن سعر اليوم"
            grouped: dict[str, list[str]] = {}
            for s in snapshot:
                grouped.setdefault(s["group_label"], []).append(
                    f"{s['label']} {s['value']}"
                )
            summary_parts = [f"{g}: ({' / '.join(vals)})" for g, vals in grouped.items()]
            body = " • ".join(summary_parts)
            if custom_note:
                body = f"{body} — {custom_note.strip()}"
        else:
            title = "✏️ تم تعديل سعر اليوم"
            if diffs:
                parts = []
                for d in diffs:
                    if d["change"] == "modified":
                        parts.append(
                            f"{d['group_label']} - {d['label']}: {d['old_value']} ← {d['new_value']} {d['unit']}"
                        )
                    elif d["change"] == "added":
                        parts.append(
                            f"إضافة {d['group_label']} - {d['label']}: {d['new_value']} {d['unit']}"
                        )
                    elif d["change"] == "removed":
                        parts.append(f"حذف {d['group_label']} - {d['label']}")
                body = " • ".join(parts)
            else:
                body = "تم تحديث نشرة الأسعار اليومية"
            if custom_note:
                body = f"{body} — {custom_note.strip()}"

        conn.execute(
            """
            INSERT INTO price_history
            (event_type, title, message, diff_json, snapshot_json, bulletin_date, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                event_type,
                title,
                body,
                json.dumps(diffs, ensure_ascii=False),
                json.dumps(snapshot, ensure_ascii=False),
                final_bdate,
                ts,
            ),
        )

        notif_event = "price_announce" if event_type == "announce" else "price_update"
        payload = {
            "event_type": event_type,
            "bulletin_date": final_bdate,
            "diffs": diffs,
            "prices": snapshot,
        }
        cur = conn.execute(
            """
            INSERT INTO notifications (audience, event_type, title, body, payload_json, is_read, created_at)
            VALUES ('public', ?, ?, ?, ?, 0, ?)
            """,
            (notif_event, title, body, json.dumps(payload, ensure_ascii=False), ts),
        )
        notif_id = cur.lastrowid
        conn.commit()

        return {
            "notification": {
                "id": notif_id,
                "audience": "public",
                "event_type": notif_event,
                "title": title,
                "body": body,
                "payload": payload,
                "created_at": ts,
            },
            "diffs": diffs,
            "prices": snapshot,
            "bulletin_date": final_bdate,
            "event_type": event_type,
            "updated_at": ts,
        }
    finally:
        conn.close()


def list_price_history(limit: int = 100) -> list[dict[str, Any]]:
    conn = get_conn()
    try:
        rows = conn.execute(
            "SELECT * FROM price_history ORDER BY id DESC LIMIT ?", (limit,)
        ).fetchall()
        out = []
        for r in rows:
            d = dict(r)
            try:
                d["diffs"] = json.loads(d.pop("diff_json") or "[]")
            except Exception:
                d["diffs"] = []
            try:
                d["snapshot"] = json.loads(d.pop("snapshot_json") or "[]")
            except Exception:
                d["snapshot"] = []
            out.append(d)
        return out
    finally:
        conn.close()


# ----------------------- Registrations -----------------------

def _row_to_reg(r: sqlite3.Row) -> dict[str, Any]:
    d = dict(r)
    try:
        d["extra_details"] = json.loads(d.pop("extra_details_json") or "[]")
    except Exception:
        d["extra_details"] = []
    try:
        d["extra_state"] = json.loads(d.pop("extra_state_json") or "{}")
    except Exception:
        d["extra_state"] = {}
    d["is_deleted"] = bool(d.get("is_deleted"))
    return d


def find_existing_registration(device_id: str = "", whatsapp: str = "") -> dict[str, Any] | None:
    conn = get_conn()
    try:
        wnorm = normalize_phone(whatsapp)
        if device_id:
            row = conn.execute(
                "SELECT * FROM registrations WHERE device_id=? AND is_deleted=0 ORDER BY id DESC LIMIT 1",
                (device_id.strip(),),
            ).fetchone()
            if row:
                return _row_to_reg(row)
        if wnorm:
            row = conn.execute(
                "SELECT * FROM registrations WHERE whatsapp_norm=? AND is_deleted=0 ORDER BY id DESC LIMIT 1",
                (wnorm,),
            ).fetchone()
            if row:
                return _row_to_reg(row)
        return None
    finally:
        conn.close()


def get_registration_by_id(reg_id: int) -> dict[str, Any] | None:
    conn = get_conn()
    try:
        row = conn.execute("SELECT * FROM registrations WHERE id=?", (reg_id,)).fetchone()
        return _row_to_reg(row) if row else None
    finally:
        conn.close()


def list_registrations(
    include_deleted: bool = False,
    only_deleted: bool = False,
    search: str = "",
    gov: str = "",
    center: str = "",
    category: str = "",
    source: str = "",
) -> list[dict[str, Any]]:
    conn = get_conn()
    try:
        where = []
        params: list[Any] = []
        if only_deleted:
            where.append("is_deleted=1")
        elif not include_deleted:
            where.append("is_deleted=0")
        if gov:
            where.append("gov=?")
            params.append(gov)
        if center:
            where.append("center=?")
            params.append(center)
        if source:
            where.append("source=?")
            params.append(source)
        if category:
            where.append("category LIKE ?")
            params.append(f"%{category}%")
        if search:
            like = f"%{search}%"
            where.append(
                "(full_name LIKE ? OR facility_name LIKE ? OR whatsapp LIKE ? OR phone2 LIKE ? "
                "OR gov LIKE ? OR center LIKE ? OR village LIKE ? OR address LIKE ? OR category LIKE ?)"
            )
            params.extend([like] * 9)

        sql = "SELECT * FROM registrations"
        if where:
            sql += " WHERE " + " AND ".join(where)
        sql += " ORDER BY id DESC"
        rows = conn.execute(sql, params).fetchall()
        return [_row_to_reg(r) for r in rows]
    finally:
        conn.close()


def create_registration(payload: dict[str, Any], source: str = "web", user_agent: str = "") -> dict[str, Any]:
    ts = now_iso()
    wnorm = normalize_phone(payload.get("whatsapp", ""))
    conn = get_conn()
    try:
        cur = conn.execute(
            """
            INSERT INTO registrations (
                device_id, source, user_agent, title, full_name, whatsapp, whatsapp_norm, phone2,
                facility_name, category, job_title, extra_details_json, extra_state_json,
                gov, center, village, address, notes, is_deleted, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
            """,
            (
                str(payload.get("device_id") or "").strip(),
                source,
                user_agent[:300],
                str(payload.get("title") or "").strip(),
                str(payload.get("full_name") or "").strip(),
                str(payload.get("whatsapp") or "").strip(),
                wnorm,
                str(payload.get("phone2") or "").strip(),
                str(payload.get("facility_name") or "").strip(),
                str(payload.get("category") or "").strip(),
                str(payload.get("job_title") or "").strip(),
                json.dumps(payload.get("extra_details") or [], ensure_ascii=False),
                json.dumps(payload.get("extra_state") or {}, ensure_ascii=False),
                str(payload.get("gov") or "").strip(),
                str(payload.get("center") or "").strip(),
                str(payload.get("village") or "").strip(),
                str(payload.get("address") or "").strip(),
                str(payload.get("notes") or "").strip(),
                ts,
                ts,
            ),
        )
        reg_id = cur.lastrowid
        conn.commit()
    finally:
        conn.close()
    return get_registration_by_id(reg_id)  # type: ignore[return-value]


def update_registration(reg_id: int, payload: dict[str, Any]) -> dict[str, Any] | None:
    existing = get_registration_by_id(reg_id)
    if not existing:
        return None
    ts = now_iso()
    whatsapp = str(payload.get("whatsapp", existing["whatsapp"])).strip()
    wnorm = normalize_phone(whatsapp)
    conn = get_conn()
    try:
        conn.execute(
            """
            UPDATE registrations SET
                title=?, full_name=?, whatsapp=?, whatsapp_norm=?, phone2=?,
                facility_name=?, category=?, job_title=?, extra_details_json=?, extra_state_json=?,
                gov=?, center=?, village=?, address=?, notes=?, updated_at=?
            WHERE id=?
            """,
            (
                str(payload.get("title", existing["title"])).strip(),
                str(payload.get("full_name", existing["full_name"])).strip(),
                whatsapp,
                wnorm,
                str(payload.get("phone2", existing["phone2"])).strip(),
                str(payload.get("facility_name", existing["facility_name"])).strip(),
                str(payload.get("category", existing["category"])).strip(),
                str(payload.get("job_title", existing["job_title"])).strip(),
                json.dumps(payload.get("extra_details", existing["extra_details"]), ensure_ascii=False),
                json.dumps(payload.get("extra_state", existing["extra_state"]), ensure_ascii=False),
                str(payload.get("gov", existing["gov"])).strip(),
                str(payload.get("center", existing["center"])).strip(),
                str(payload.get("village", existing["village"])).strip(),
                str(payload.get("address", existing["address"])).strip(),
                str(payload.get("notes", existing["notes"])).strip(),
                ts,
                reg_id,
            ),
        )
        conn.commit()
    finally:
        conn.close()
    return get_registration_by_id(reg_id)


def soft_delete_registration(reg_id: int) -> bool:
    conn = get_conn()
    try:
        cur = conn.execute(
            "UPDATE registrations SET is_deleted=1, deleted_at=?, updated_at=? WHERE id=?",
            (now_iso(), now_iso(), reg_id),
        )
        conn.commit()
        return cur.rowcount > 0
    finally:
        conn.close()


def restore_registration(reg_id: int) -> bool:
    conn = get_conn()
    try:
        cur = conn.execute(
            "UPDATE registrations SET is_deleted=0, deleted_at=NULL, updated_at=? WHERE id=?",
            (now_iso(), reg_id),
        )
        conn.commit()
        return cur.rowcount > 0
    finally:
        conn.close()


def permanent_delete_registration(reg_id: int) -> bool:
    conn = get_conn()
    try:
        cur = conn.execute("DELETE FROM registrations WHERE id=?", (reg_id,))
        conn.commit()
        return cur.rowcount > 0
    finally:
        conn.close()


def empty_trash() -> int:
    conn = get_conn()
    try:
        cur = conn.execute("DELETE FROM registrations WHERE is_deleted=1")
        conn.commit()
        return cur.rowcount
    finally:
        conn.close()


# ----------------------- Notifications -----------------------

def create_notification(
    audience: str,
    event_type: str,
    title: str,
    body: str,
    payload: dict[str, Any] | None = None,
) -> dict[str, Any]:
    ts = now_iso()
    conn = get_conn()
    try:
        cur = conn.execute(
            """
            INSERT INTO notifications (audience, event_type, title, body, payload_json, is_read, created_at)
            VALUES (?, ?, ?, ?, ?, 0, ?)
            """,
            (audience, event_type, title, body, json.dumps(payload or {}, ensure_ascii=False), ts),
        )
        nid = cur.lastrowid
        conn.commit()
        return {
            "id": nid,
            "audience": audience,
            "event_type": event_type,
            "title": title,
            "body": body,
            "payload": payload or {},
            "is_read": False,
            "created_at": ts,
        }
    finally:
        conn.close()


def list_notifications(audience: str, limit: int = 50) -> list[dict[str, Any]]:
    conn = get_conn()
    try:
        rows = conn.execute(
            "SELECT * FROM notifications WHERE audience=? ORDER BY id DESC LIMIT ?",
            (audience, limit),
        ).fetchall()
        out = []
        for r in rows:
            d = dict(r)
            d["is_read"] = bool(d["is_read"])
            try:
                d["payload"] = json.loads(d.pop("payload_json") or "{}")
            except Exception:
                d["payload"] = {}
            out.append(d)
        return out
    finally:
        conn.close()


def mark_notifications_read(audience: str) -> int:
    conn = get_conn()
    try:
        cur = conn.execute(
            "UPDATE notifications SET is_read=1 WHERE audience=? AND is_read=0",
            (audience,),
        )
        conn.commit()
        return cur.rowcount
    finally:
        conn.close()


# ----------------------- Reports -----------------------

def build_reports() -> dict[str, Any]:
    conn = get_conn()
    try:
        total_active = conn.execute("SELECT COUNT(*) FROM registrations WHERE is_deleted=0").fetchone()[0]
        total_trash = conn.execute("SELECT COUNT(*) FROM registrations WHERE is_deleted=1").fetchone()[0]
        today_prefix = datetime.now().strftime("%Y-%m-%d")
        today_count = conn.execute(
            "SELECT COUNT(*) FROM registrations WHERE is_deleted=0 AND created_at LIKE ?",
            (f"{today_prefix}%",),
        ).fetchone()[0]
        unread_admin = conn.execute(
            "SELECT COUNT(*) FROM notifications WHERE audience='admin' AND is_read=0"
        ).fetchone()[0]

        by_source = [
            {"label": r["source"], "count": r["c"]}
            for r in conn.execute(
                "SELECT source, COUNT(*) c FROM registrations WHERE is_deleted=0 GROUP BY source ORDER BY c DESC"
            ).fetchall()
        ]
        by_gov = [
            {"label": r["gov"] or "غير محدد", "count": r["c"]}
            for r in conn.execute(
                "SELECT gov, COUNT(*) c FROM registrations WHERE is_deleted=0 GROUP BY gov ORDER BY c DESC LIMIT 27"
            ).fetchall()
        ]
        by_center = [
            {"label": f"{r['gov']} - {r['center']}", "gov": r["gov"], "center": r["center"], "count": r["c"]}
            for r in conn.execute(
                "SELECT gov, center, COUNT(*) c FROM registrations WHERE is_deleted=0 GROUP BY gov, center ORDER BY c DESC LIMIT 25"
            ).fetchall()
        ]
        by_date = [
            {"label": r["d"], "count": r["c"]}
            for r in conn.execute(
                "SELECT substr(created_at, 1, 10) d, COUNT(*) c FROM registrations WHERE is_deleted=0 GROUP BY d ORDER BY d DESC LIMIT 14"
            ).fetchall()
        ]

        # Category split (comma-separated categories)
        cat_counts: dict[str, int] = {}
        for r in conn.execute("SELECT category FROM registrations WHERE is_deleted=0").fetchall():
            for part in str(r["category"] or "").replace("،", ",").split(","):
                p = part.strip()
                if p:
                    cat_counts[p] = cat_counts.get(p, 0) + 1
        by_category = [
            {"label": k, "count": v}
            for k, v in sorted(cat_counts.items(), key=lambda x: x[1], reverse=True)
        ]

        return {
            "total_active": total_active,
            "total_trash": total_trash,
            "today_count": today_count,
            "unread_admin_notifications": unread_admin,
            "price_changes_count": conn.execute("SELECT COUNT(*) FROM price_history").fetchone()[0],
            "by_source": by_source,
            "by_gov": by_gov,
            "by_center": by_center,
            "by_category": by_category,
            "by_date": list(reversed(by_date)),
        }
    finally:
        conn.close()
