"""Crew record queries, provenance-preserving edits, and flight management."""
from __future__ import annotations

import json
import sqlite3
from typing import Any

from .audit import get_record_audit, log_audit
from .db import utc_now
from .documents import ensure_vessel
from .validation import validate_record

EDITABLE_FIELDS = (
    "full_name",
    "position",
    "nationality",
    "date_of_birth",
    "passport_number",
    "passport_expiration_date",
    "cruise_line",
    "vessel_name",
    "arrival_date",
    "embarkation_date",
    "hotel_name",
    "reason_for_stay",
    "transportation_provider",
    "issuer_address",
    "issuer_phone",
    "issuer_email",
    "enclosed_notes",
)

SORT_COLUMNS = {
    "full_name": "r.full_name",
    "passport_number": "r.passport_number",
    "nationality": "r.nationality",
    "vessel_name": "r.vessel_name",
    "arrival_date": "r.arrival_date",
    "embarkation_date": "r.embarkation_date",
    "ocr_status": "r.ocr_status",
    "review_status": "r.review_status",
    "updated_at": "r.updated_at",
}


def _safe_json(text: str | None, default: Any) -> Any:
    if not text:
        return default
    try:
        return json.loads(text)
    except Exception:
        return default


def list_records(conn: sqlite3.Connection, params: dict[str, str]) -> dict[str, Any]:
    where: list[str] = []
    args: list[Any] = []

    q = (params.get("q") or "").strip()
    if q:
        like = f"%{q}%"
        where.append("(r.full_name LIKE ? OR r.passport_number LIKE ? OR r.vessel_name LIKE ? OR r.nationality LIKE ? OR d.original_filename LIKE ?)")
        args.extend([like, like, like, like, like])

    passport = (params.get("passport") or "").strip()
    if passport:
        where.append("r.passport_number LIKE ?")
        args.append(f"%{passport}%")

    vessel = (params.get("vessel") or "").strip()
    if vessel:
        where.append("r.vessel_name = ?")
        args.append(vessel)

    status = (params.get("status") or "").strip().upper()
    if status:
        statuses = [s.strip() for s in status.split(",") if s.strip()]
        placeholders = ",".join("?" for _ in statuses)
        where.append(f"r.review_status IN ({placeholders})")
        args.extend(statuses)

    ocr_status = (params.get("ocr_status") or "").strip().upper()
    if ocr_status:
        where.append("r.ocr_status = ?")
        args.append(ocr_status)

    arrival_from = (params.get("arrival_from") or "").strip()
    if arrival_from:
        where.append("r.arrival_date >= ?")
        args.append(arrival_from)

    arrival_to = (params.get("arrival_to") or "").strip()
    if arrival_to:
        where.append("r.arrival_date <= ?")
        args.append(arrival_to)

    embark_from = (params.get("embark_from") or "").strip()
    if embark_from:
        where.append("r.embarkation_date >= ?")
        args.append(embark_from)

    embark_to = (params.get("embark_to") or "").strip()
    if embark_to:
        where.append("r.embarkation_date <= ?")
        args.append(embark_to)

    where_sql = f"WHERE {' AND '.join(where)}" if where else ""

    sort_key = params.get("sort_by") or "embarkation_date"
    sort_col = SORT_COLUMNS.get(sort_key, "r.embarkation_date")
    sort_dir = "DESC" if (params.get("sort_dir") or "asc").lower() == "desc" else "ASC"

    try:
        page = max(1, int(params.get("page") or "1"))
    except ValueError:
        page = 1
    try:
        page_size = min(100, max(1, int(params.get("page_size") or "10")))
    except ValueError:
        page_size = 10

    total = conn.execute(
        f"SELECT COUNT(*) FROM crew_records r JOIN documents d ON d.id = r.document_id {where_sql}",
        args,
    ).fetchone()[0]

    offset = (page - 1) * page_size
    rows = conn.execute(
        f"""
        SELECT r.id, r.document_id, r.full_name, r.position, r.nationality,
               r.date_of_birth, r.passport_number, r.passport_expiration_date,
               r.cruise_line, r.vessel_name, r.arrival_date, r.embarkation_date,
               r.hotel_name, r.reason_for_stay, r.ocr_status, r.review_status,
               r.confidence_score, r.handwritten_json, r.is_demo, r.updated_at,
               d.original_filename, d.mime_type, d.file_size, d.created_at AS uploaded_at
        FROM crew_records r
        JOIN documents d ON d.id = r.document_id
        {where_sql}
        ORDER BY {sort_col} {sort_dir}, r.id DESC
        LIMIT ? OFFSET ?
        """,
        (*args, page_size, offset),
    ).fetchall()

    items = []
    for row in rows:
        item = dict(row)
        hw = _safe_json(item.pop("handwritten_json", "{}"), {})
        item["has_handwritten"] = bool(isinstance(hw, dict) and hw)
        items.append(item)

    # Summary counts (always unfiltered across full table)
    summary_row = conn.execute(
        """
        SELECT
            COUNT(*) AS total,
            SUM(CASE WHEN review_status = 'NEEDS_REVIEW' THEN 1 ELSE 0 END) AS needs_review,
            SUM(CASE WHEN review_status = 'VERIFIED' THEN 1 ELSE 0 END) AS verified,
            SUM(CASE WHEN review_status = 'APPROVED' THEN 1 ELSE 0 END) AS approved,
            SUM(CASE WHEN review_status IN ('UPLOADED', 'PROCESSING') THEN 1 ELSE 0 END) AS processing,
            SUM(CASE WHEN review_status = 'FAILED' THEN 1 ELSE 0 END) AS failed
        FROM crew_records
        """
    ).fetchone()

    return {
        "items": items,
        "total": total,
        "page": page,
        "page_size": page_size,
        "summary": {k: int(summary_row[k] or 0) for k in summary_row.keys()},
    }


def get_record_detail(conn: sqlite3.Connection, record_id: int) -> dict[str, Any] | None:
    row = conn.execute(
        """
        SELECT r.*, d.original_filename, d.mime_type, d.file_size, d.page_count,
               d.processing_status, d.processing_error, d.sha256_hash, d.created_at AS uploaded_at,
               u_ver.full_name AS verified_by_name,
               u_app.full_name AS approved_by_name,
               u_rej.full_name AS rejected_by_name
        FROM crew_records r
        JOIN documents d ON d.id = r.document_id
        LEFT JOIN users u_ver ON u_ver.id = r.verified_by_user_id
        LEFT JOIN users u_app ON u_app.id = r.approved_by_user_id
        LEFT JOIN users u_rej ON u_rej.id = r.rejected_by_user_id
        WHERE r.id = ?
        """,
        (record_id,),
    ).fetchone()
    if not row:
        return None

    data = dict(row)
    original_ocr = _safe_json(data.pop("original_ocr_values_json", "{}"), {})
    field_meta = _safe_json(data.pop("field_meta_json", "{}"), {})
    handwritten = _safe_json(data.pop("handwritten_json", "{}"), {})

    flights = [
        dict(f)
        for f in conn.execute(
            "SELECT id, flight_number, travel_date, origin, destination, depart_time, arrive_time, source, sort_order "
            "FROM flight_details WHERE crew_record_id = ? ORDER BY sort_order ASC, id ASC",
            (record_id,),
        ).fetchall()
    ]

    latest_ext = conn.execute(
        "SELECT id, provider, layout_id, api_status, processing_time_ms, error_message, raw_response_json, is_demo, created_at "
        "FROM extraction_results WHERE document_id = ? ORDER BY id DESC LIMIT 1",
        (data["document_id"],),
    ).fetchone()

    review_history = [
        dict(h)
        for h in conn.execute(
            "SELECT id, reviewer_name, action, previous_status, new_status, comments, created_at "
            "FROM review_history WHERE crew_record_id = ? ORDER BY created_at DESC, id DESC",
            (record_id,),
        ).fetchall()
    ]

    audit_trail = get_record_audit(conn, record_id, data["document_id"])
    validation = validate_record({**data, "handwritten": handwritten}, flights, field_meta)

    return {
        "record": {
            **data,
            "enclosed_passport_copy": bool(data["enclosed_passport_copy"]),
            "enclosed_travel_itinerary": bool(data["enclosed_travel_itinerary"]),
            "enclosed_hotel_reservation": bool(data["enclosed_hotel_reservation"]),
            "original_ocr_values": original_ocr,
            "field_meta": field_meta,
            "handwritten": handwritten,
        },
        "flights": flights,
        "validation": validation,
        "extraction": dict(latest_ext) if latest_ext else None,
        "review_history": review_history,
        "audit_logs": audit_trail,
    }


def update_record_draft(
    conn: sqlite3.Connection,
    record_id: int,
    payload: dict[str, Any],
    user: dict[str, Any],
) -> dict[str, Any]:
    """Update editable fields, flights, and enclosed doc flags while NEVER overwriting original OCR."""
    existing = conn.execute("SELECT * FROM crew_records WHERE id = ?", (record_id,)).fetchone()
    if not existing:
        raise ValueError("Record not found.")
    if existing["review_status"] == "APPROVED":
        raise PermissionError("Approved records are locked. Reopen the record before making edits.")

    original_ocr = _safe_json(existing["original_ocr_values_json"], {})
    field_meta = _safe_json(existing["field_meta_json"], {})

    updates: dict[str, Any] = {}
    changed_count = 0

    for field in EDITABLE_FIELDS:
        if field not in payload:
            continue
        new_val = str(payload.get(field) if payload.get(field) is not None else "").strip()
        old_val = str(existing[field] or "").strip()
        if new_val != old_val:
            updates[field] = new_val
            changed_count += 1
            orig_val = str(original_ocr.get(field) or "")
            if field != "enclosed_notes":
                if not new_val:
                    new_status = "missing"
                elif not orig_val:
                    new_status = "manually_entered"
                elif new_val == orig_val:
                    new_status = "extracted"
                else:
                    new_status = "corrected"
                field_meta[field] = {
                    "status": new_status,
                    "original_value": orig_val,
                    "updated_by": user["full_name"],
                    "updated_at": utc_now(),
                }
            log_audit(
                conn,
                "crew_record",
                record_id,
                "FIELD_MODIFIED",
                user,
                field_name=field,
                previous_value=old_val,
                new_value=new_val,
            )

    # Enclosed documents manual checkboxes
    for flag in ("enclosed_passport_copy", "enclosed_travel_itinerary", "enclosed_hotel_reservation"):
        if flag in payload:
            new_bool = 1 if payload[flag] else 0
            if new_bool != int(existing[flag]):
                updates[flag] = new_bool
                changed_count += 1
                log_audit(
                    conn,
                    "crew_record",
                    record_id,
                    "ENCLOSED_DOC_TOGGLED",
                    user,
                    field_name=flag,
                    previous_value=bool(existing[flag]),
                    new_value=bool(new_bool),
                )

    if "vessel_name" in updates:
        updates["vessel_id"] = ensure_vessel(
            conn,
            updates["vessel_name"],
            updates.get("cruise_line", existing["cruise_line"]),
        )

    now = utc_now()
    updates["field_meta_json"] = json.dumps(field_meta)
    updates["updated_at"] = now

    set_clause = ", ".join(f"{k} = ?" for k in updates.keys())
    conn.execute(
        f"UPDATE crew_records SET {set_clause} WHERE id = ?",
        (*updates.values(), record_id),
    )

    # Flights update (add/edit/remove)
    if "flights" in payload and isinstance(payload["flights"], list):
        old_flights = conn.execute(
            "SELECT flight_number, travel_date, origin, destination, depart_time, arrive_time FROM flight_details WHERE crew_record_id = ? ORDER BY sort_order",
            (record_id,),
        ).fetchall()
        conn.execute("DELETE FROM flight_details WHERE crew_record_id = ?", (record_id,))
        clean_flights = []
        for idx, leg in enumerate(payload["flights"]):
            if not isinstance(leg, dict):
                continue
            fn = str(leg.get("flight_number") or "").strip()
            td = str(leg.get("travel_date") or "").strip()
            ori = str(leg.get("origin") or "").strip().upper()
            dst = str(leg.get("destination") or "").strip().upper()
            dep = str(leg.get("depart_time") or "").strip()
            arr = str(leg.get("arrive_time") or "").strip()
            src = str(leg.get("source") or "manual")
            if src not in ("extracted", "corrected", "manual"):
                src = "manual"
            if not any((fn, td, ori, dst, dep, arr)):
                continue
            conn.execute(
                """
                INSERT INTO flight_details (
                    crew_record_id, flight_number, travel_date, origin, destination,
                    depart_time, arrive_time, source, sort_order, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (record_id, fn, td, ori, dst, dep, arr, src, idx, now, now),
            )
            clean_flights.append(f"{fn} {ori}->{dst}".strip())

        if len(old_flights) != len(clean_flights) or changed_count == 0:
            log_audit(
                conn,
                "crew_record",
                record_id,
                "FLIGHTS_UPDATED",
                user,
                previous_value=f"{len(old_flights)} leg(s)",
                new_value=f"{len(clean_flights)} leg(s)",
            )

    return get_record_detail(conn, record_id)  # type: ignore[return-value]
