"""Document upload validation, duplicate detection, controlled storage, and OCR orchestration."""
from __future__ import annotations

import hashlib
import json
import re
import sqlite3
import uuid
from pathlib import Path
from typing import Any

from .audit import log_audit
from .config import ALLOWED_EXTENSIONS, MAX_UPLOAD_BYTES, MIME_BY_EXTENSION, STORAGE_DIR
from .db import utc_now
from .emphas_client import (
    EmphasAPIError,
    EmphasClient,
    emphas_client,
    map_header_to_record_fields,
    map_line_items_to_flights,
)
from .validation import validate_record

SAFE_NAME_RE = re.compile(r"[^A-Za-z0-9._-]+")


def sanitize_filename(filename: str) -> str:
    base = Path(filename or "document.pdf").name.strip()
    cleaned = SAFE_NAME_RE.sub("_", base).strip("._")
    return cleaned or "document.pdf"


def sniff_magic_mime(data: bytes) -> str | None:
    if data.startswith(b"%PDF"):
        return "application/pdf"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    return None


def validate_upload_file(filename: str, content: bytes) -> tuple[str, str]:
    """Validate format, magic bytes, and 25 MB limit. Returns (safe_name, mime_type)."""
    safe_name = sanitize_filename(filename)
    ext = Path(safe_name).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise ValueError("Unsupported file format. Please upload PDF, PNG, or JPG files only.")
    if not content:
        raise ValueError("Uploaded file is empty.")
    if len(content) > MAX_UPLOAD_BYTES:
        raise ValueError("File exceeds the 25 MB maximum upload size.")
    magic_mime = sniff_magic_mime(content)
    expected_mime = MIME_BY_EXTENSION[ext]
    if magic_mime and magic_mime != expected_mime:
        # Allow jpg/jpeg mismatch as both map to image/jpeg
        raise ValueError("File contents do not match its file extension.")
    if not magic_mime:
        raise ValueError("File does not appear to be a valid PDF, PNG, or JPG document.")
    return safe_name, expected_mime


def compute_sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def ensure_vessel(conn: sqlite3.Connection, vessel_name: str, cruise_line: str = "") -> int | None:
    name = (vessel_name or "").strip()
    if not name:
        return None
    row = conn.execute("SELECT id FROM vessels WHERE name = ? COLLATE NOCASE", (name,)).fetchone()
    if row:
        return int(row["id"])
    now = utc_now()
    cur = conn.execute(
        "INSERT INTO vessels (name, cruise_line, is_demo, created_at, updated_at) VALUES (?, ?, 0, ?, ?)",
        (name, (cruise_line or "Unassigned").strip(), now, now),
    )
    return int(cur.lastrowid)


def save_uploaded_document(
    conn: sqlite3.Connection,
    filename: str,
    content: bytes,
    user: dict[str, Any],
    *,
    allow_duplicate: bool = False,
) -> dict[str, Any]:
    """Validate, persist document on disk + DB, and detect duplicates safely."""
    safe_name, mime_type = validate_upload_file(filename, content)
    sha256 = compute_sha256(content)

    existing = conn.execute(
        "SELECT id, original_filename, processing_status, created_at FROM documents WHERE sha256_hash = ? ORDER BY id ASC LIMIT 1",
        (sha256,),
    ).fetchone()
    if existing and not allow_duplicate:
        return {
            "duplicate_warning": True,
            "existing_document": dict(existing),
            "message": f"A file with identical contents already exists ('{existing['original_filename']}'). Confirm to upload again or open the existing record.",
        }

    ext = Path(safe_name).suffix.lower()
    storage_key = f"{uuid.uuid4().hex}{ext}"
    STORAGE_DIR.mkdir(parents=True, exist_ok=True)
    target = STORAGE_DIR / storage_key
    target.write_bytes(content)

    now = utc_now()
    cur = conn.execute(
        """
        INSERT INTO documents (
            original_filename, storage_key, mime_type, file_size, sha256_hash,
            processing_status, duplicate_of_document_id, uploaded_by_user_id,
            is_demo, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'WAITING_FOR_EXTRACTION', ?, ?, 0, ?, ?)
        """,
        (
            safe_name,
            storage_key,
            mime_type,
            len(content),
            sha256,
            existing["id"] if existing else None,
            user["id"],
            now,
            now,
        ),
    )
    doc_id = int(cur.lastrowid)

    # Create paired crew_record shell (no duplicate created on retry!)
    rec_cur = conn.execute(
        """
        INSERT INTO crew_records (
            document_id, ocr_status, review_status, is_demo, created_at, updated_at
        ) VALUES (?, 'UPLOADED', 'UPLOADED', 0, ?, ?)
        """,
        (doc_id, now, now),
    )
    record_id = int(rec_cur.lastrowid)

    log_audit(
        conn,
        "document",
        doc_id,
        "DOCUMENT_UPLOADED",
        user,
        new_value=safe_name,
        comments="Duplicate upload explicitly confirmed." if existing else "",
    )

    return {
        "duplicate_warning": False,
        "document_id": doc_id,
        "record_id": record_id,
        "original_filename": safe_name,
        "mime_type": mime_type,
        "file_size": len(content),
        "processing_status": "WAITING_FOR_EXTRACTION",
    }


def run_extraction_for_document(
    conn: sqlite3.Connection,
    document_id: int,
    user: dict[str, Any] | None,
    client: EmphasClient | None = None,
) -> dict[str, Any]:
    """Execute real Emphas OCR extraction for an uploaded document without duplicating records."""
    ocr = client or emphas_client
    doc = conn.execute("SELECT * FROM documents WHERE id = ?", (document_id,)).fetchone()
    if not doc:
        raise ValueError("Document not found.")

    record = conn.execute("SELECT * FROM crew_records WHERE document_id = ?", (document_id,)).fetchone()
    if not record:
        now = utc_now()
        cur = conn.execute(
            "INSERT INTO crew_records (document_id, ocr_status, review_status, is_demo, created_at, updated_at) VALUES (?, 'PROCESSING', 'PROCESSING', 0, ?, ?)",
            (document_id, now, now),
        )
        record_id = int(cur.lastrowid)
    else:
        record_id = int(record["id"])

    def _set_stage(stage: str) -> None:
        conn.execute(
            "UPDATE documents SET processing_status = ?, updated_at = ? WHERE id = ?",
            (stage, utc_now(), document_id),
        )
        conn.execute(
            "UPDATE crew_records SET ocr_status = 'PROCESSING', review_status = 'PROCESSING', updated_at = ? WHERE id = ?",
            (utc_now(), record_id),
        )
        conn.commit()

    log_audit(conn, "document", document_id, "OCR_STARTED", user, comments="Calling Emphas Document Extraction API.")
    file_path = STORAGE_DIR / doc["storage_key"]

    try:
        result = ocr.extract_document(
            file_path=file_path,
            original_filename=doc["original_filename"],
            mime_type=doc["mime_type"],
            on_stage=_set_stage,
        )
    except EmphasAPIError as exc:
        now = utc_now()
        conn.execute(
            "INSERT INTO extraction_results (document_id, provider, layout_id, api_status, error_message, is_demo, created_at) VALUES (?, 'emphas', ?, 'failed', ?, 0, ?)",
            (document_id, ocr.layout_id, exc.message, now),
        )
        conn.execute(
            "UPDATE documents SET processing_status = 'FAILED', processing_error = ?, updated_at = ? WHERE id = ?",
            (exc.message, now, document_id),
        )
        conn.execute(
            "UPDATE crew_records SET ocr_status = 'FAILED', review_status = 'FAILED', updated_at = ? WHERE id = ?",
            (now, record_id),
        )
        log_audit(conn, "document", document_id, "OCR_FAILED", user, comments=exc.message)
        return {
            "success": False,
            "document_id": document_id,
            "record_id": record_id,
            "processing_status": "FAILED",
            "error_code": exc.code,
            "error": exc.message,
            "retryable": exc.retryable,
        }

    # Successful real API extraction — persist raw response separately
    now = utc_now()
    header = result["header_details"]
    line_items = result["line_items"]
    handwritten = result["handwritten"]
    conf_raw = result["confidence"]
    conf_score = float(conf_raw) if isinstance(conf_raw, (int, float)) else None

    conn.execute(
        """
        INSERT INTO extraction_results (
            document_id, provider, layout_id, api_status, raw_response_json,
            header_details_json, line_items_json, handwritten_json,
            confidence_json, processing_time_ms, is_demo, created_at
        ) VALUES (?, 'emphas', ?, 'success', ?, ?, ?, ?, ?, ?, 0, ?)
        """,
        (
            document_id,
            ocr.layout_id,
            json.dumps(result["raw_response"]),
            json.dumps(header),
            json.dumps(line_items),
            json.dumps(handwritten),
            json.dumps(conf_raw) if conf_raw is not None else None,
            result["processing_time_ms"],
            now,
        ),
    )

    mapped = map_header_to_record_fields(header)
    flights = map_line_items_to_flights(line_items)
    vessel_id = ensure_vessel(conn, mapped["vessel_name"], mapped["cruise_line"])

    # Build provenance metadata preserving original OCR values cleanly
    original_snapshot: dict[str, str] = {}
    field_meta: dict[str, dict[str, str]] = {}
    for k, v in mapped.items():
        original_snapshot[k] = v
        field_meta[k] = {
            "status": "extracted" if v else "not_extracted",
            "original_value": v,
        }

    val_check = validate_record({**mapped, "handwritten": handwritten}, flights, field_meta)
    needs_review = (not val_check["valid_for_approval"]) or val_check["has_handwritten"]
    doc_stage = "NEEDS_REVIEW" if needs_review else "EXTRACTION_COMPLETED"
    ocr_status = "NEEDS_REVIEW" if needs_review else "EXTRACTED"
    review_status = "NEEDS_REVIEW" if needs_review else "EXTRACTED"

    conn.execute(
        """
        UPDATE crew_records SET
            vessel_id = ?,
            letter_title = ?, full_name = ?, position = ?, nationality = ?,
            date_of_birth = ?, passport_number = ?, passport_expiration_date = ?,
            cruise_line = ?, vessel_name = ?, arrival_date = ?, embarkation_date = ?,
            hotel_name = ?, reason_for_stay = ?, transportation_provider = ?,
            issuer_address = ?, issuer_phone = ?, issuer_email = ?,
            original_ocr_values_json = ?, field_meta_json = ?, handwritten_json = ?,
            ocr_status = ?, review_status = ?, confidence_score = ?, updated_at = ?
        WHERE id = ?
        """,
        (
            vessel_id,
            mapped["letter_title"],
            mapped["full_name"],
            mapped["position"],
            mapped["nationality"],
            mapped["date_of_birth"],
            mapped["passport_number"],
            mapped["passport_expiration_date"],
            mapped["cruise_line"],
            mapped["vessel_name"],
            mapped["arrival_date"],
            mapped["embarkation_date"],
            mapped["hotel_name"],
            mapped["reason_for_stay"],
            mapped["transportation_provider"],
            mapped["issuer_address"],
            mapped["issuer_phone"],
            mapped["issuer_email"],
            json.dumps(original_snapshot),
            json.dumps(field_meta),
            json.dumps(handwritten),
            ocr_status,
            review_status,
            conf_score,
            now,
            record_id,
        ),
    )

    # Replace flights idempotently on retry
    conn.execute("DELETE FROM flight_details WHERE crew_record_id = ?", (record_id,))
    for idx, f in enumerate(flights):
        conn.execute(
            """
            INSERT INTO flight_details (
                crew_record_id, flight_number, travel_date, origin, destination,
                depart_time, arrive_time, source, sort_order, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'extracted', ?, ?, ?)
            """,
            (
                record_id,
                f["flight_number"],
                f["travel_date"],
                f["origin"],
                f["destination"],
                f["depart_time"],
                f["arrive_time"],
                idx,
                now,
                now,
            ),
        )

    conn.execute(
        "UPDATE documents SET processing_status = ?, processing_error = NULL, updated_at = ? WHERE id = ?",
        (doc_stage, now, document_id),
    )

    log_audit(
        conn,
        "document",
        document_id,
        "OCR_COMPLETED",
        user,
        comments=f"Extracted in {result['processing_time_ms']} ms via Emphas layout '{ocr.layout_id}'. "
        f"{val_check['error_count']} validation error(s) flagged.",
    )

    return {
        "success": True,
        "document_id": document_id,
        "record_id": record_id,
        "processing_status": doc_stage,
        "review_status": review_status,
        "processing_time_ms": result["processing_time_ms"],
        "validation": val_check,
    }


def list_documents(conn: sqlite3.Connection, limit: int = 50) -> list[dict[str, Any]]:
    rows = conn.execute(
        """
        SELECT d.id, d.original_filename, d.mime_type, d.file_size, d.processing_status,
               d.processing_error, d.duplicate_of_document_id, d.is_demo, d.created_at, d.updated_at,
               r.id AS record_id, r.full_name AS crew_name, r.vessel_name, r.ocr_status,
               r.review_status, r.confidence_score
        FROM documents d
        LEFT JOIN crew_records r ON r.document_id = d.id
        ORDER BY d.created_at DESC, d.id DESC
        LIMIT ?
        """,
        (min(int(limit), 200),),
    ).fetchall()
    return [dict(r) for r in rows]


def get_document_by_id(conn: sqlite3.Connection, document_id: int) -> dict[str, Any] | None:
    row = conn.execute(
        """
        SELECT d.*, r.id AS record_id, r.full_name AS crew_name, r.vessel_name, r.review_status
        FROM documents d
        LEFT JOIN crew_records r ON r.document_id = d.id
        WHERE d.id = ?
        """,
        (document_id,),
    ).fetchone()
    if not row:
        return None
    data = dict(row)
    data.pop("storage_key", None)
    return data


def get_document_file_info(conn: sqlite3.Connection, document_id: int) -> tuple[Path, str, str] | None:
    row = conn.execute(
        "SELECT storage_key, original_filename, mime_type FROM documents WHERE id = ?",
        (document_id,),
    ).fetchone()
    if not row:
        return None
    path = (STORAGE_DIR / row["storage_key"]).resolve()
    # Path traversal safety guard
    if not str(path).startswith(str(STORAGE_DIR.resolve())):
        return None
    if not path.exists():
        return None
    return path, row["original_filename"], row["mime_type"]
