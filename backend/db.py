"""SQLite relational database schema and connection helpers."""
from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Iterator

from .config import DATA_DIR, DB_PATH, STORAGE_DIR


def utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


SCHEMA_SQL = """
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    full_name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('coordinator', 'reviewer', 'admin')),
    title TEXT NOT NULL DEFAULT 'Port Coordinator',
    password_hash TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS vessels (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    cruise_line TEXT NOT NULL,
    imo_number TEXT,
    berth_default TEXT,
    is_demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS documents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    original_filename TEXT NOT NULL,
    storage_key TEXT NOT NULL UNIQUE,
    mime_type TEXT NOT NULL,
    file_size INTEGER NOT NULL,
    sha256_hash TEXT NOT NULL,
    page_count INTEGER,
    processing_status TEXT NOT NULL CHECK (
        processing_status IN (
            'UPLOADED',
            'WAITING_FOR_EXTRACTION',
            'AUTHENTICATING',
            'EXTRACTING',
            'EXTRACTION_COMPLETED',
            'NEEDS_REVIEW',
            'FAILED'
        )
    ),
    processing_error TEXT,
    duplicate_of_document_id INTEGER,
    uploaded_by_user_id INTEGER,
    is_demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (duplicate_of_document_id) REFERENCES documents(id) ON DELETE SET NULL,
    FOREIGN KEY (uploaded_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_documents_sha256 ON documents(sha256_hash);
CREATE INDEX IF NOT EXISTS idx_documents_status ON documents(processing_status);
CREATE INDEX IF NOT EXISTS idx_documents_created ON documents(created_at DESC);

CREATE TABLE IF NOT EXISTS extraction_results (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    document_id INTEGER NOT NULL,
    provider TEXT NOT NULL DEFAULT 'emphas',
    layout_id TEXT NOT NULL DEFAULT 'letter_of_guarantee',
    api_status TEXT NOT NULL,
    raw_response_json TEXT,
    header_details_json TEXT,
    line_items_json TEXT,
    handwritten_json TEXT,
    confidence_json TEXT,
    processing_time_ms INTEGER,
    error_message TEXT,
    is_demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_extraction_document ON extraction_results(document_id);

CREATE TABLE IF NOT EXISTS crew_records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    document_id INTEGER NOT NULL UNIQUE,
    vessel_id INTEGER,
    -- Section A: Crew Details
    full_name TEXT NOT NULL DEFAULT '',
    position TEXT NOT NULL DEFAULT '',
    nationality TEXT NOT NULL DEFAULT '',
    date_of_birth TEXT NOT NULL DEFAULT '',
    passport_number TEXT NOT NULL DEFAULT '',
    passport_expiration_date TEXT NOT NULL DEFAULT '',
    -- Section B: Vessel & Embarkation Details
    cruise_line TEXT NOT NULL DEFAULT '',
    vessel_name TEXT NOT NULL DEFAULT '',
    arrival_date TEXT NOT NULL DEFAULT '',
    embarkation_date TEXT NOT NULL DEFAULT '',
    -- Section C: Hotel & Stay Details
    hotel_name TEXT NOT NULL DEFAULT '',
    reason_for_stay TEXT NOT NULL DEFAULT '',
    transportation_provider TEXT NOT NULL DEFAULT '',
    -- Section E: Issuer & Contact Details
    letter_title TEXT NOT NULL DEFAULT 'Letter of Guarantee',
    issuer_address TEXT NOT NULL DEFAULT '',
    issuer_phone TEXT NOT NULL DEFAULT '',
    issuer_email TEXT NOT NULL DEFAULT '',
    -- Section F: Enclosed Documents (operator-verified flags, NOT assumed from LoG text)
    enclosed_passport_copy INTEGER NOT NULL DEFAULT 0,
    enclosed_travel_itinerary INTEGER NOT NULL DEFAULT 0,
    enclosed_hotel_reservation INTEGER NOT NULL DEFAULT 0,
    enclosed_notes TEXT NOT NULL DEFAULT '',
    -- Provenance & original OCR snapshot (never overwritten by manual edits)
    original_ocr_values_json TEXT NOT NULL DEFAULT '{}',
    field_meta_json TEXT NOT NULL DEFAULT '{}',
    handwritten_json TEXT NOT NULL DEFAULT '{}',
    -- Workflow status
    ocr_status TEXT NOT NULL CHECK (
        ocr_status IN ('UPLOADED', 'PROCESSING', 'EXTRACTED', 'NEEDS_REVIEW', 'FAILED')
    ),
    review_status TEXT NOT NULL CHECK (
        review_status IN ('UPLOADED', 'PROCESSING', 'EXTRACTED', 'NEEDS_REVIEW', 'VERIFIED', 'APPROVED', 'REJECTED', 'FAILED')
    ),
    confidence_score REAL,
    override_used INTEGER NOT NULL DEFAULT 0,
    override_reason TEXT,
    verified_by_user_id INTEGER,
    verified_at TEXT,
    approved_by_user_id INTEGER,
    approved_at TEXT,
    rejected_by_user_id INTEGER,
    rejected_at TEXT,
    rejection_reason TEXT,
    is_demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE,
    FOREIGN KEY (vessel_id) REFERENCES vessels(id) ON DELETE SET NULL,
    FOREIGN KEY (verified_by_user_id) REFERENCES users(id) ON DELETE SET NULL,
    FOREIGN KEY (approved_by_user_id) REFERENCES users(id) ON DELETE SET NULL,
    FOREIGN KEY (rejected_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_records_review_status ON crew_records(review_status);
CREATE INDEX IF NOT EXISTS idx_records_ocr_status ON crew_records(ocr_status);
CREATE INDEX IF NOT EXISTS idx_records_vessel ON crew_records(vessel_id);
CREATE INDEX IF NOT EXISTS idx_records_embarkation ON crew_records(embarkation_date);
CREATE INDEX IF NOT EXISTS idx_records_name ON crew_records(full_name);
CREATE INDEX IF NOT EXISTS idx_records_passport ON crew_records(passport_number);

CREATE TABLE IF NOT EXISTS flight_details (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    crew_record_id INTEGER NOT NULL,
    flight_number TEXT NOT NULL DEFAULT '',
    travel_date TEXT NOT NULL DEFAULT '',
    origin TEXT NOT NULL DEFAULT '',
    destination TEXT NOT NULL DEFAULT '',
    depart_time TEXT NOT NULL DEFAULT '',
    arrive_time TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT 'extracted' CHECK (source IN ('extracted', 'corrected', 'manual')),
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (crew_record_id) REFERENCES crew_records(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_flights_record ON flight_details(crew_record_id, sort_order);

CREATE TABLE IF NOT EXISTS review_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    crew_record_id INTEGER NOT NULL,
    reviewer_user_id INTEGER,
    reviewer_name TEXT NOT NULL,
    action TEXT NOT NULL,
    previous_status TEXT,
    new_status TEXT,
    comments TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    FOREIGN KEY (crew_record_id) REFERENCES crew_records(id) ON DELETE CASCADE,
    FOREIGN KEY (reviewer_user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_review_history_record ON review_history(crew_record_id, created_at DESC);

CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    entity_type TEXT NOT NULL,
    entity_id INTEGER NOT NULL,
    action TEXT NOT NULL,
    actor_user_id INTEGER,
    actor_name TEXT NOT NULL,
    field_name TEXT,
    previous_value TEXT,
    new_value TEXT,
    comments TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_logs(entity_type, entity_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);

CREATE TRIGGER IF NOT EXISTS trg_audit_logs_no_update
BEFORE UPDATE ON audit_logs
BEGIN
    SELECT RAISE(ABORT, 'audit_logs is immutable');
END;

CREATE TRIGGER IF NOT EXISTS trg_audit_logs_no_delete
BEFORE DELETE ON audit_logs
BEGIN
    SELECT RAISE(ABORT, 'audit_logs is immutable');
END;
"""


def get_connection() -> sqlite3.Connection:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    STORAGE_DIR.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH), timeout=15.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA journal_mode = WAL;")
    return conn


@contextmanager
def db_session() -> Iterator[sqlite3.Connection]:
    conn = get_connection()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    STORAGE_DIR.mkdir(parents=True, exist_ok=True)
    with db_session() as conn:
        conn.executescript(SCHEMA_SQL)
