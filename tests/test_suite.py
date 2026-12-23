"""Comprehensive unit and integration tests for Delisle Walwyn Port OCR."""
from __future__ import annotations

import io
import json
import os
import sqlite3
import sys
import tempfile
import unittest
import urllib.error
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

# Isolate test DB and storage before importing backend modules
_TMP = tempfile.TemporaryDirectory()
os.environ["PORT_OCR_DATA_DIR"] = _TMP.name
os.environ["PORT_OCR_DB_PATH"] = str(Path(_TMP.name) / "test.db")
os.environ["PORT_OCR_STORAGE_DIR"] = str(Path(_TMP.name) / "docs")

from backend.auth import authenticate_user, create_session_token, verify_session_token  # noqa: E402
from backend.db import db_session, init_db  # noqa: E402
from backend.documents import (  # noqa: E402
    run_extraction_for_document,
    save_uploaded_document,
    validate_upload_file,
)
from backend.emphas_client import EmphasAPIError, EmphasClient  # noqa: E402
from backend.records import get_record_detail, list_records, update_record_draft  # noqa: E402
from backend.reports import export_records_csv, get_dashboard_summary  # noqa: E402
from backend.seed import seed_database  # noqa: E402
from backend.validation import validate_record  # noqa: E402
from backend.workflow import approve_record, reject_record, reopen_record, verify_record  # noqa: E402

SAMPLE_PDF = b"%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF\n"


class _FakeResponse:
    def __init__(self, body: str):
        self._body = body.encode("utf-8")

    def read(self) -> bytes:
        return self._body

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


class PortOCRTestSuite(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        init_db()
        with db_session() as conn:
            seed_database(conn)

    def test_01_seed_and_auth_rbac(self) -> None:
        with db_session() as conn:
            coord = authenticate_user(conn, "portservicessxm@delislewalwyn.com", "PortServices2024!")
            self.assertIsNotNone(coord)
            self.assertEqual(coord["role"], "coordinator")

            bad = authenticate_user(conn, "portservicessxm@delislewalwyn.com", "WrongPassword!")
            self.assertIsNone(bad)

            tok = create_session_token(coord)
            payload = verify_session_token(tok)
            self.assertEqual(payload["sub"], coord["id"])

            # Verify no fabricated confidence scores exist on demo records
            rows = conn.execute("SELECT confidence_score FROM crew_records WHERE is_demo = 1").fetchall()
            self.assertEqual(len(rows), 12)
            self.assertTrue(all(r["confidence_score"] is None for r in rows))

            # Dashboard reports zero live runs honesty
            dash = get_dashboard_summary(conn)
            self.assertIsNone(dash["kpis"]["ocr_success_rate"])
            self.assertEqual(dash["kpis"]["ocr_real_runs"], 0)
            self.assertEqual(dash["kpis"]["demo_letters"], 12)

    def test_02_audit_logs_immutable(self) -> None:
        with db_session() as conn:
            first_id = conn.execute("SELECT id FROM audit_logs LIMIT 1").fetchone()["id"]
            with self.assertRaises(sqlite3.IntegrityError):
                conn.execute("UPDATE audit_logs SET comments = 'tampered' WHERE id = ?", (first_id,))
            with self.assertRaises(sqlite3.IntegrityError):
                conn.execute("DELETE FROM audit_logs WHERE id = ?", (first_id,))

    def test_03_upload_validation_and_duplicates(self) -> None:
        with self.assertRaises(ValueError):
            validate_upload_file("malware.exe", b"MZ\x90\x00")
        with self.assertRaises(ValueError):
            validate_upload_file("spoof.pdf", b"not-a-real-pdf-header")
        with self.assertRaises(ValueError):
            validate_upload_file("huge.pdf", b"%PDF" + b"0" * (25 * 1024 * 1024 + 10))

        with db_session() as conn:
            coord = authenticate_user(conn, "portservicessxm@delislewalwyn.com", "PortServices2024!")
            first = save_uploaded_document(conn, "LoG_Test_Crew.pdf", SAMPLE_PDF, coord)
            self.assertFalse(first["duplicate_warning"])
            dup = save_uploaded_document(conn, "LoG_Test_Crew_Copy.pdf", SAMPLE_PDF, coord)
            self.assertTrue(dup["duplicate_warning"])
            confirmed = save_uploaded_document(conn, "LoG_Test_Crew_Copy.pdf", SAMPLE_PDF, coord, allow_duplicate=True)
            self.assertFalse(confirmed["duplicate_warning"])

    def test_04_emphas_client_token_reuse_and_401_refresh(self) -> None:
        calls = []

        def fake_opener(req, timeout=60):
            url = req.full_url
            auth = req.headers.get("Authorization", "")
            ct = req.headers.get("Content-type", req.headers.get("Content-Type", ""))
            calls.append((url, auth, ct))
            if url.endswith("/assign_token_session"):
                n = sum(1 for c in calls if c[0].endswith("/assign_token_session"))
                return _FakeResponse(json.dumps({"access_token": f"tok_{n}"}))
            if url.endswith("/file_upload"):
                self.assertIn("multipart/form-data; boundary=", ct)
                self.assertIn(b"letter_of_guarantee", req.data)
                if auth == "Bearer tok_1" and sum(1 for c in calls if c[0].endswith("/file_upload")) == 2:
                    raise urllib.error.HTTPError(url, 401, "Unauthorized", {}, io.BytesIO(b""))
                return _FakeResponse(json.dumps({
                    "status": "success",
                    "data": {
                        "HeaderDetails": {
                            "letter_title": "Letter of Guarantee",
                            "name": "DOE, JANE",
                            "position": "Chef de Partie",
                            "nationality": "Canada",
                            "date_of_birth": "1992-03-14",
                            "issuer_address": "100 Port Rd",
                            "issuer_phone": "555-0100",
                            "issuer_email": "ops@cruise.example",
                            "hotel_details": "Grand Case Resort",
                            "reason_for_stay": "EMBARKING",
                            "transportation": "DELISLE WALWYN",
                        },
                        "LineItemDetails": [
                            {"Flight#": "AC 990", "Date": "20 DEC 2024", "From": "YYZ", "To": "SXM", "Depart": "08:00", "Arrive": "13:30"}
                        ],
                        "Handwritten": {},
                    },
                }))
            raise AssertionError(f"Unexpected URL {url}")

        tmp_pdf = Path(_TMP.name) / "sample_ocr.pdf"
        tmp_pdf.write_bytes(SAMPLE_PDF + b"unique")
        client = EmphasClient(opener=fake_opener)

        # First upload acquires tok_1
        r1 = client.extract_document(tmp_pdf, "sample_ocr.pdf", "application/pdf")
        self.assertEqual(r1["api_status"], "success")
        self.assertIsNone(r1["confidence"])  # Not invented!
        self.assertEqual(sum(1 for c in calls if c[0].endswith("/assign_token_session")), 1)
        # Ensure token is NEVER exposed in status check
        st = client.get_status()
        self.assertTrue(st["token_cached"])
        self.assertNotIn("tok_1", json.dumps(st))

        # Second upload gets 401 on tok_1 -> auto-refreshes to tok_2 and succeeds
        r2 = client.extract_document(tmp_pdf, "sample_ocr.pdf", "application/pdf")
        self.assertEqual(r2["api_status"], "success")
        self.assertEqual(sum(1 for c in calls if c[0].endswith("/assign_token_session")), 2)

    def test_05_extraction_provenance_validation_and_workflow(self) -> None:
        def fake_opener(req, timeout=60):
            if req.full_url.endswith("/assign_token_session"):
                return _FakeResponse(json.dumps({"access_token": "tok_live"}))
            return _FakeResponse(json.dumps({
                "status": "success",
                "data": {
                    "HeaderDetails": {
                        "letter_title": "Letter of Guarantee",
                        "name": "TEST, MARINER",
                        "position": "Bosun",
                        "nationality": "Norway",
                        "date_of_birth": "",
                        "issuer_email": "bad-email",
                    },
                    "LineItemDetails": [],
                    "Handwritten": {"note": "check visa"},
                },
            }))

        with db_session() as conn:
            coord = authenticate_user(conn, "portservicessxm@delislewalwyn.com", "PortServices2024!")
            reviewer = authenticate_user(conn, "marcia.foga@delislewalwyn.com", "PortReview2024!")
            saved = save_uploaded_document(conn, "LoG_Mariner.pdf", SAMPLE_PDF + b"mariner", coord)
            res = run_extraction_for_document(conn, saved["document_id"], coord, client=EmphasClient(opener=fake_opener))
            self.assertTrue(res["success"])
            self.assertEqual(res["processing_status"], "NEEDS_REVIEW")

            rec_id = res["record_id"]
            # Cannot approve incomplete record normally
            with self.assertRaises(ValueError):
                approve_record(conn, rec_id, coord)
            # Coordinator cannot override
            with self.assertRaises(PermissionError):
                approve_record(conn, rec_id, coord, override=True, override_reason="Need urgent boarding")

            # Manual edit preserves original OCR values
            updated = update_record_draft(
                conn,
                rec_id,
                {
                    "full_name": "TEST, MARINER SR.",
                    "date_of_birth": "1990-01-15",
                    "passport_number": "NO998877",
                    "passport_expiration_date": "2030-01-01",
                    "vessel_name": "Rhapsody of the Seas",
                    "arrival_date": "2024-12-20",
                    "embarkation_date": "2024-12-21",
                    "issuer_email": "ops@mariner.example",
                    "flights": [
                        {"flight_number": "KL 785", "travel_date": "20 DEC 2024", "origin": "AMS", "destination": "SXM", "depart_time": "10:15", "arrive_time": "14:20"}
                    ],
                },
                coord,
            )
            self.assertEqual(updated["record"]["original_ocr_values"]["full_name"], "TEST, MARINER")
            self.assertEqual(updated["record"]["field_meta"]["full_name"]["status"], "corrected")
            self.assertEqual(updated["record"]["field_meta"]["date_of_birth"]["status"], "manually_entered")
            self.assertTrue(updated["validation"]["valid_for_approval"])

            # Verify -> Approve -> Locked -> Reopen by Reviewer
            verify_record(conn, rec_id, reviewer, "Verified")
            approved = approve_record(conn, rec_id, reviewer, "Cleared")
            self.assertEqual(approved["record"]["review_status"], "APPROVED")
            with self.assertRaises(PermissionError):
                update_record_draft(conn, rec_id, {"position": "Master"}, coord)
            reopened = reopen_record(conn, rec_id, reviewer, "Check flight leg")
            self.assertEqual(reopened["record"]["review_status"], "NEEDS_REVIEW")

            # Reject requires reason
            with self.assertRaises(ValueError):
                reject_record(conn, rec_id, reviewer, "")
            rejected = reject_record(conn, rec_id, reviewer, "Expired visa attachment")
            self.assertEqual(rejected["record"]["review_status"], "REJECTED")

            # CSV export contains real rows
            csv_text = export_records_csv(conn, {"q": "MARINER"})
            self.assertIn("TEST, MARINER SR.", csv_text)
            self.assertIn("LIVE", csv_text)


    def test_06_validation_edge_cases(self) -> None:
        v = validate_record(
            {
                "full_name": "X",
                "position": "Y",
                "nationality": "Z",
                "date_of_birth": "not-a-date",
                "passport_number": "P1",
                "passport_expiration_date": "2020-01-01",
                "vessel_name": "Ship",
                "arrival_date": "2024-12-20",
                "embarkation_date": "2024-12-19",
                "issuer_email": "wrong",
                "handwritten": {},
            },
            [{"flight_number": "AA 1", "travel_date": "", "origin": "MIA", "destination": "", "depart_time": "", "arrive_time": ""}],
        )
        codes = {i["code"] for i in v["issues"]}
        self.assertIn("INVALID_DATE", codes)
        self.assertIn("INVALID_EMAIL", codes)
        self.assertIn("ARRIVAL_AFTER_EMBARK", codes)
        self.assertIn("INCOMPLETE_FLIGHT", codes)
        self.assertFalse(v["has_handwritten"])

    def test_07_records_filter_pagination(self) -> None:
        with db_session() as conn:
            res = list_records(conn, {"vessel": "Rhapsody of the Seas", "page": "1", "page_size": "5"})
            self.assertGreaterEqual(res["total"], 5)
            self.assertEqual(len(res["items"]), 5)


if __name__ == "__main__":
    unittest.main(verbosity=2)
