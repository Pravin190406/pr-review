"""Immutable audit trail and review history helpers."""
from __future__ import annotations

import sqlite3
from typing import Any

from .db import utc_now

SENSITIVE_FIELDS = {"passport_number", "date_of_birth", "passport_expiration_date"}


def _mask_for_audit(field_name: str | None, value: Any) -> str | None:
    if value is None:
        return None
    text = str(value)
    if not text:
        return ""
    if field_name in SENSITIVE_FIELDS and len(text) > 4:
        return text[:2] + "•" * (len(text) - 4) + text[-2:]
    return text[:500]


def log_audit(
    conn: sqlite3.Connection,
    entity_type: str,
    entity_id: int,
    action: str,
    actor: dict[str, Any] | None,
    *,
    field_name: str | None = None,
    previous_value: Any = None,
    new_value: Any = None,
    comments: str = "",
) -> None:
    conn.execute(
        """
        INSERT INTO audit_logs (
            entity_type, entity_id, action, actor_user_id, actor_name,
            field_name, previous_value, new_value, comments, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            entity_type,
            int(entity_id),
            action,
            actor["id"] if actor else None,
            actor["full_name"] if actor else "System",
            field_name,
            _mask_for_audit(field_name, previous_value),
            _mask_for_audit(field_name, new_value),
            (comments or "")[:1000],
            utc_now(),
        ),
    )


def add_review_history(
    conn: sqlite3.Connection,
    crew_record_id: int,
    reviewer: dict[str, Any] | None,
    action: str,
    previous_status: str | None,
    new_status: str | None,
    comments: str = "",
) -> None:
    conn.execute(
        """
        INSERT INTO review_history (
            crew_record_id, reviewer_user_id, reviewer_name, action,
            previous_status, new_status, comments, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            int(crew_record_id),
            reviewer["id"] if reviewer else None,
            reviewer["full_name"] if reviewer else "System",
            action,
            previous_status,
            new_status,
            (comments or "")[:1000],
            utc_now(),
        ),
    )


def get_record_audit(conn: sqlite3.Connection, crew_record_id: int, document_id: int) -> list[dict[str, Any]]:
    rows = conn.execute(
        """
        SELECT id, entity_type, entity_id, action, actor_user_id, actor_name,
               field_name, previous_value, new_value, comments, created_at
        FROM audit_logs
        WHERE (entity_type = 'crew_record' AND entity_id = ?)
           OR (entity_type = 'document' AND entity_id = ?)
        ORDER BY created_at DESC, id DESC
        """,
        (crew_record_id, document_id),
    ).fetchall()
    return [dict(r) for r in rows]
