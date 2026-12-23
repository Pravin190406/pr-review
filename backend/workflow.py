"""Approval workflow state machine with validation guards and audit trail."""
from __future__ import annotations

import json
import sqlite3
from typing import Any

from .audit import add_review_history, log_audit
from .auth import has_role
from .db import utc_now
from .records import get_record_detail


def _load_for_validation(conn: sqlite3.Connection, record_id: int) -> dict[str, Any]:
    detail = get_record_detail(conn, record_id)
    if not detail:
        raise ValueError("Record not found.")
    return detail


def verify_record(conn: sqlite3.Connection, record_id: int, user: dict[str, Any], comments: str = "") -> dict[str, Any]:
    detail = _load_for_validation(conn, record_id)
    rec = detail["record"]
    prev = rec["review_status"]
    if prev == "APPROVED":
        raise PermissionError("Approved record cannot be re-verified without reopening.")

    # Mark populated fields as verified in field_meta without erasing original_value
    meta = dict(rec["field_meta"])
    for k, status in detail["validation"]["field_statuses"].items():
        if status not in ("missing", "not_extracted", "needs_correction"):
            entry = dict(meta.get(k) or {})
            entry["status"] = "verified"
            meta[k] = entry

    now = utc_now()
    conn.execute(
        """
        UPDATE crew_records
        SET review_status = 'VERIFIED', field_meta_json = ?,
            verified_by_user_id = ?, verified_at = ?, updated_at = ?
        WHERE id = ?
        """,
        (json.dumps(meta), user["id"], now, now, record_id),
    )
    add_review_history(conn, record_id, user, "VERIFIED", prev, "VERIFIED", comments)
    log_audit(conn, "crew_record", record_id, "RECORD_VERIFIED", user, previous_value=prev, new_value="VERIFIED", comments=comments)
    return get_record_detail(conn, record_id)  # type: ignore[return-value]


def approve_record(
    conn: sqlite3.Connection,
    record_id: int,
    user: dict[str, Any],
    comments: str = "",
    *,
    override: bool = False,
    override_reason: str = "",
) -> dict[str, Any]:
    detail = _load_for_validation(conn, record_id)
    rec = detail["record"]
    prev = rec["review_status"]
    val = detail["validation"]

    if prev == "APPROVED":
        return detail

    override_used = 0
    applied_reason = None

    if not val["valid_for_approval"]:
        if not override:
            missing_msgs = "; ".join(i["message"] for i in val["issues"] if i["severity"] == "error")
            raise ValueError(f"Cannot approve incomplete record: {missing_msgs}")
        if not has_role(user, {"admin", "reviewer"}):
            raise PermissionError("Only a Reviewer or Administrator may override mandatory validation errors.")
        if not (override_reason or "").strip():
            raise ValueError("An override reason is required to approve an incomplete record.")
        override_used = 1
        applied_reason = override_reason.strip()

    now = utc_now()
    conn.execute(
        """
        UPDATE crew_records
        SET review_status = 'APPROVED', approved_by_user_id = ?, approved_at = ?,
            override_used = ?, override_reason = ?, updated_at = ?
        WHERE id = ?
        """,
        (user["id"], now, override_used, applied_reason, now, record_id),
    )
    note = comments or ""
    if override_used:
        note = f"[OVERRIDE: {applied_reason}] {note}".strip()
    add_review_history(conn, record_id, user, "APPROVED_OVERRIDE" if override_used else "APPROVED", prev, "APPROVED", note)
    log_audit(
        conn,
        "crew_record",
        record_id,
        "RECORD_APPROVED_OVERRIDE" if override_used else "RECORD_APPROVED",
        user,
        previous_value=prev,
        new_value="APPROVED",
        comments=note,
    )
    return get_record_detail(conn, record_id)  # type: ignore[return-value]


def reject_record(conn: sqlite3.Connection, record_id: int, user: dict[str, Any], comments: str = "") -> dict[str, Any]:
    detail = _load_for_validation(conn, record_id)
    prev = detail["record"]["review_status"]
    reason = (comments or "").strip()
    if not reason:
        raise ValueError("Please provide a rejection reason.")

    now = utc_now()
    conn.execute(
        """
        UPDATE crew_records
        SET review_status = 'REJECTED', rejected_by_user_id = ?, rejected_at = ?,
            rejection_reason = ?, updated_at = ?
        WHERE id = ?
        """,
        (user["id"], now, reason, now, record_id),
    )
    add_review_history(conn, record_id, user, "REJECTED", prev, "REJECTED", reason)
    log_audit(conn, "crew_record", record_id, "RECORD_REJECTED", user, previous_value=prev, new_value="REJECTED", comments=reason)
    return get_record_detail(conn, record_id)  # type: ignore[return-value]


def reopen_record(conn: sqlite3.Connection, record_id: int, user: dict[str, Any], comments: str = "") -> dict[str, Any]:
    if not has_role(user, {"admin", "reviewer"}):
        raise PermissionError("Only a Reviewer or Administrator may reopen a finalized record.")
    detail = _load_for_validation(conn, record_id)
    prev = detail["record"]["review_status"]
    if prev not in ("APPROVED", "REJECTED", "VERIFIED"):
        return detail

    now = utc_now()
    conn.execute(
        "UPDATE crew_records SET review_status = 'NEEDS_REVIEW', updated_at = ? WHERE id = ?",
        (now, record_id),
    )
    add_review_history(conn, record_id, user, "REOPENED", prev, "NEEDS_REVIEW", comments)
    log_audit(conn, "crew_record", record_id, "RECORD_REOPENED", user, previous_value=prev, new_value="NEEDS_REVIEW", comments=comments)
    return get_record_detail(conn, record_id)  # type: ignore[return-value]


def add_comment(conn: sqlite3.Connection, record_id: int, user: dict[str, Any], comment: str) -> dict[str, Any]:
    text = (comment or "").strip()
    if not text:
        raise ValueError("Comment cannot be empty.")
    detail = _load_for_validation(conn, record_id)
    status = detail["record"]["review_status"]
    add_review_history(conn, record_id, user, "COMMENT", status, status, text)
    log_audit(conn, "crew_record", record_id, "COMMENT_ADDED", user, comments=text)
    return get_record_detail(conn, record_id)  # type: ignore[return-value]
