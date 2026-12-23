"""Dashboard analytics, operational reports, and RFC 4180 CSV export."""
from __future__ import annotations

import csv
import io
import json
import sqlite3
from datetime import datetime, timezone
from typing import Any

from .records import list_records


def _today_prefix() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def get_dashboard_summary(conn: sqlite3.Connection) -> dict[str, Any]:
    today = _today_prefix()

    kpis = conn.execute(
        """
        SELECT
            COUNT(*) AS total_letters,
            SUM(CASE WHEN is_demo = 0 THEN 1 ELSE 0 END) AS live_letters,
            SUM(CASE WHEN is_demo = 1 THEN 1 ELSE 0 END) AS demo_letters,
            SUM(CASE WHEN review_status = 'NEEDS_REVIEW' THEN 1 ELSE 0 END) AS pending_review,
            SUM(CASE WHEN review_status = 'APPROVED' THEN 1 ELSE 0 END) AS approved_records,
            SUM(CASE WHEN review_status = 'VERIFIED' THEN 1 ELSE 0 END) AS verified_records,
            SUM(CASE WHEN review_status = 'FAILED' THEN 1 ELSE 0 END) AS failed_records,
            SUM(CASE WHEN review_status = 'REJECTED' THEN 1 ELSE 0 END) AS rejected_records
        FROM crew_records
        """
    ).fetchone()

    docs_today = conn.execute(
        "SELECT COUNT(*) AS cnt, SUM(CASE WHEN is_demo = 0 THEN 1 ELSE 0 END) AS live_cnt FROM documents WHERE substr(created_at, 1, 10) = ?",
        (today,),
    ).fetchone()

    # Real OCR metrics computed STRICTLY from actual non-demo Emphas extraction runs
    real_ocr = conn.execute(
        """
        SELECT
            COUNT(*) AS total_runs,
            SUM(CASE WHEN api_status = 'success' THEN 1 ELSE 0 END) AS success_runs,
            AVG(CASE WHEN api_status = 'success' THEN processing_time_ms ELSE NULL END) AS avg_ms
        FROM extraction_results
        WHERE is_demo = 0
        """
    ).fetchone()

    real_runs = int(real_ocr["total_runs"] or 0)
    ocr_success_rate = round((int(real_ocr["success_runs"] or 0) / real_runs) * 100, 1) if real_runs > 0 else None
    avg_processing_ms = int(round(real_ocr["avg_ms"])) if real_ocr["avg_ms"] is not None else None

    # Processing overview breakdown
    uploaded_cnt = conn.execute("SELECT COUNT(*) FROM documents").fetchone()[0]
    extracted_cnt = conn.execute(
        "SELECT COUNT(*) FROM documents WHERE processing_status IN ('EXTRACTION_COMPLETED', 'NEEDS_REVIEW')"
    ).fetchone()[0]
    overview_chart = [
        {"label": "Uploaded", "count": int(uploaded_cnt), "color": "#4C7D66"},
        {"label": "Extracted", "count": int(extracted_cnt), "color": "#087443"},
        {"label": "Pending Review", "count": int(kpis["pending_review"] or 0), "color": "#E5BE1B"},
        {"label": "Approved", "count": int(kpis["approved_records"] or 0), "color": "#075C37"},
    ]

    recent_docs = [
        dict(r)
        for r in conn.execute(
            """
            SELECT d.id AS document_id, d.original_filename, d.processing_status,
                   d.is_demo, d.created_at AS uploaded_at,
                   r.id AS record_id, r.full_name AS crew_name, r.vessel_name,
                   r.ocr_status, r.review_status, r.confidence_score
            FROM documents d
            LEFT JOIN crew_records r ON r.document_id = d.id
            ORDER BY d.created_at DESC, d.id DESC
            LIMIT 8
            """
        ).fetchall()
    ]

    pending_rows = conn.execute(
        """
        SELECT r.id, r.full_name, r.vessel_name, r.nationality, r.passport_number,
               r.date_of_birth, r.passport_expiration_date, r.handwritten_json,
               r.review_status, r.is_demo, d.original_filename
        FROM crew_records r
        JOIN documents d ON d.id = r.document_id
        WHERE r.review_status IN ('NEEDS_REVIEW', 'FAILED', 'EXTRACTED')
        ORDER BY CASE WHEN r.review_status = 'FAILED' THEN 0 ELSE 1 END, r.updated_at DESC
        LIMIT 8
        """
    ).fetchall()

    pending_queue = []
    for row in pending_rows:
        reasons = []
        if not (row["passport_number"] or "").strip():
            reasons.append("Missing passport #")
        if not (row["date_of_birth"] or "").strip():
            reasons.append("Missing DOB")
        if not (row["passport_expiration_date"] or "").strip():
            reasons.append("Missing passport expiry")
        try:
            hw = json.loads(row["handwritten_json"] or "{}")
            if isinstance(hw, dict) and hw:
                reasons.append("Handwritten content")
        except Exception:
            pass
        if row["review_status"] == "FAILED":
            reasons.append("OCR processing failed")
        if not reasons:
            reasons.append("Awaiting operator verification")
        pending_queue.append(
            {
                "record_id": row["id"],
                "full_name": row["full_name"] or row["original_filename"],
                "vessel_name": row["vessel_name"] or "Unassigned",
                "status": row["review_status"],
                "is_demo": bool(row["is_demo"]),
                "reasons": reasons,
            }
        )

    upcoming_embarkations = [
        dict(r)
        for r in conn.execute(
            """
            SELECT r.id AS record_id, r.full_name, r.position, r.vessel_name,
                   r.arrival_date, r.embarkation_date, r.review_status, r.is_demo
            FROM crew_records r
            WHERE r.embarkation_date != ''
            ORDER BY r.embarkation_date ASC
            LIMIT 6
            """
        ).fetchall()
    ]

    vessel_summary = [
        dict(r)
        for r in conn.execute(
            """
            SELECT v.id, v.name, v.cruise_line, v.is_demo,
                   COUNT(r.id) AS total_records,
                   SUM(CASE WHEN r.review_status = 'NEEDS_REVIEW' THEN 1 ELSE 0 END) AS needs_review,
                   SUM(CASE WHEN r.review_status = 'APPROVED' THEN 1 ELSE 0 END) AS approved,
                   SUM(CASE WHEN r.review_status = 'VERIFIED' THEN 1 ELSE 0 END) AS verified
            FROM vessels v
            LEFT JOIN crew_records r ON r.vessel_id = v.id
            GROUP BY v.id
            ORDER BY total_records DESC, v.name ASC
            """
        ).fetchall()
    ]

    return {
        "kpis": {
            "total_letters": int(kpis["total_letters"] or 0),
            "live_letters": int(kpis["live_letters"] or 0),
            "demo_letters": int(kpis["demo_letters"] or 0),
            "uploaded_today": int(docs_today["cnt"] or 0),
            "uploaded_today_live": int(docs_today["live_cnt"] or 0),
            "pending_review": int(kpis["pending_review"] or 0),
            "approved_records": int(kpis["approved_records"] or 0),
            "verified_records": int(kpis["verified_records"] or 0),
            "failed_records": int(kpis["failed_records"] or 0),
            "ocr_success_rate": ocr_success_rate,
            "ocr_real_runs": real_runs,
            "avg_processing_ms": avg_processing_ms,
        },
        "overview_chart": overview_chart,
        "recent_documents": recent_docs,
        "pending_queue": pending_queue,
        "upcoming_embarkations": upcoming_embarkations,
        "vessel_summary": vessel_summary,
        "has_demo_data": int(kpis["demo_letters"] or 0) > 0,
    }


def get_reports_summary(conn: sqlite3.Connection, params: dict[str, str]) -> dict[str, Any]:
    date_from = (params.get("date_from") or "").strip()
    date_to = (params.get("date_to") or "").strip()
    where_doc: list[str] = []
    args_doc: list[Any] = []
    if date_from:
        where_doc.append("substr(d.created_at, 1, 10) >= ?")
        args_doc.append(date_from)
    if date_to:
        where_doc.append("substr(d.created_at, 1, 10) <= ?")
        args_doc.append(date_to)
    w_sql = f"WHERE {' AND '.join(where_doc)}" if where_doc else ""

    daily = [
        dict(r)
        for r in conn.execute(
            f"""
            SELECT substr(d.created_at, 1, 10) AS day,
                   COUNT(*) AS total,
                   SUM(CASE WHEN d.is_demo = 0 THEN 1 ELSE 0 END) AS live_count,
                   SUM(CASE WHEN d.is_demo = 1 THEN 1 ELSE 0 END) AS demo_count,
                   SUM(CASE WHEN d.processing_status = 'FAILED' THEN 1 ELSE 0 END) AS failed_count
            FROM documents d
            {w_sql}
            GROUP BY day
            ORDER BY day DESC
            LIMIT 30
            """,
            args_doc,
        ).fetchall()
    ]

    monthly = [
        dict(r)
        for r in conn.execute(
            f"""
            SELECT substr(d.created_at, 1, 7) AS month,
                   COUNT(*) AS total,
                   SUM(CASE WHEN d.is_demo = 0 THEN 1 ELSE 0 END) AS live_count,
                   SUM(CASE WHEN d.is_demo = 1 THEN 1 ELSE 0 END) AS demo_count,
                   SUM(CASE WHEN d.processing_status = 'FAILED' THEN 1 ELSE 0 END) AS failed_count
            FROM documents d
            {w_sql}
            GROUP BY month
            ORDER BY month DESC
            LIMIT 12
            """,
            args_doc,
        ).fetchall()
    ]

    vessel_wise = [
        dict(r)
        for r in conn.execute(
            """
            SELECT COALESCE(NULLIF(r.vessel_name, ''), 'Unassigned') AS vessel_name,
                   COALESCE(NULLIF(r.cruise_line, ''), '—') AS cruise_line,
                   COUNT(*) AS total,
                   SUM(CASE WHEN r.review_status = 'NEEDS_REVIEW' THEN 1 ELSE 0 END) AS pending_review,
                   SUM(CASE WHEN r.review_status = 'VERIFIED' THEN 1 ELSE 0 END) AS verified,
                   SUM(CASE WHEN r.review_status = 'APPROVED' THEN 1 ELSE 0 END) AS approved,
                   SUM(CASE WHEN r.is_demo = 0 THEN 1 ELSE 0 END) AS live_count,
                   SUM(CASE WHEN r.is_demo = 1 THEN 1 ELSE 0 END) AS demo_count
            FROM crew_records r
            GROUP BY vessel_name, cruise_line
            ORDER BY total DESC
            """
        ).fetchall()
    ]

    failed_docs = [
        dict(r)
        for r in conn.execute(
            """
            SELECT id, original_filename, processing_error, is_demo, created_at
            FROM documents
            WHERE processing_status = 'FAILED'
            ORDER BY created_at DESC
            LIMIT 50
            """
        ).fetchall()
    ]

    pending_records = [
        dict(r)
        for r in conn.execute(
            """
            SELECT r.id, r.full_name, r.vessel_name, r.nationality, r.embarkation_date, r.is_demo, d.original_filename
            FROM crew_records r
            JOIN documents d ON d.id = r.document_id
            WHERE r.review_status = 'NEEDS_REVIEW'
            ORDER BY r.embarkation_date ASC
            """
        ).fetchall()
    ]

    approved_records = [
        dict(r)
        for r in conn.execute(
            """
            SELECT r.id, r.full_name, r.vessel_name, r.nationality, r.embarkation_date, r.approved_at, r.is_demo,
                   u.full_name AS approved_by_name
            FROM crew_records r
            LEFT JOIN users u ON u.id = r.approved_by_user_id
            WHERE r.review_status = 'APPROVED'
            ORDER BY r.approved_at DESC
            """
        ).fetchall()
    ]

    return {
        "daily": daily,
        "monthly": monthly,
        "vessel_wise": vessel_wise,
        "pending_records": pending_records,
        "approved_records": approved_records,
        "failed_documents": failed_docs,
    }


def export_records_csv(conn: sqlite3.Connection, params: dict[str, str]) -> str:
    merged = dict(params)
    merged["page"] = "1"
    merged["page_size"] = "1000"
    result = list_records(conn, merged)

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(
        [
            "Record ID",
            "Crew Member",
            "Position",
            "Nationality",
            "Date of Birth",
            "Passport Number",
            "Passport Expiration",
            "Cruise Line",
            "Vessel",
            "Arrival Date",
            "Embarkation Date",
            "Hotel",
            "Reason",
            "OCR Status",
            "Review Status",
            "Source Document",
            "Data Type",
        ]
    )
    for row in result["items"]:
        writer.writerow(
            [
                row["id"],
                row["full_name"],
                row["position"],
                row["nationality"],
                row["date_of_birth"],
                row["passport_number"],
                row["passport_expiration_date"],
                row["cruise_line"],
                row["vessel_name"],
                row["arrival_date"],
                row["embarkation_date"],
                row["hotel_name"],
                row["reason_for_stay"],
                row["ocr_status"],
                row["review_status"],
                row["original_filename"],
                "DEMO POC" if row["is_demo"] else "LIVE",
            ]
        )
    return buf.getvalue()
