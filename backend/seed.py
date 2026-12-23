"""POC demo database seeder.

All seeded crew records and vessels are explicitly marked is_demo = 1.
NO fabricated OCR confidence scores are stored (confidence_score remains NULL).
"""
from __future__ import annotations

import hashlib
import json
import sqlite3
from pathlib import Path

from .auth import hash_password
from .config import STORAGE_DIR
from .db import utc_now

DEMO_USERS = [
    ("User", "Port User", "coordinator", "Port Coordinator", "User@1234"),
    ("portservicessxm@delislewalwyn.com", "Yukti Jagtiani", "coordinator", "Port Coordinator", "PortServices2024!"),
    ("marcia.foga@delislewalwyn.com", "Marcia Foga", "reviewer", "Senior Port Reviewer", "PortReview2024!"),
    ("admin@delislewalwyn.com", "Port Operations Admin", "admin", "System Administrator", "PortAdmin2024!"),
]

DEMO_VESSELS = [
    ("Rhapsody of the Seas", "RCCL Cruises", "9116864", "Pier 1 — Point Blanche"),
    ("Symphony of the Seas", "RCCL Cruises", "9744001", "Pier 2 — Point Blanche"),
    ("Celebrity Apex", "Celebrity Cruises", "9838383", "Pier 3 — Point Blanche"),
]

# Derived from the existing Extracted_records.html and Record_detail.html
DEMO_RECORDS = [
    {
        "filename": "LoG_Brynza_Hennadii_Dec2024.png",
        "existing_storage": "demo_LoG_Brynza_Hennadii_Dec2024.png",
        "full_name": "BRYNZA, HENNADII",
        "position": "2nd Electrical Engineer",
        "nationality": "Ukraine",
        "dob": "",
        "passport": "",
        "passport_exp": "",
        "cruise_line": "RCCL Cruises",
        "vessel": "Rhapsody of the Seas",
        "arrival": "2024-12-17",
        "embark": "2024-12-18",
        "hotel": "Oyster Bay Beach Resort",
        "reason": "EMBARKING",
        "transport": "DELISLE WALWYN",
        "issuer_address": "1050 Caribbean Way, Miami, FL 33132",
        "issuer_phone": "1721-5877636",
        "issuer_email": "portservicessxm@delislewalwyn.com",
        "ocr_status": "NEEDS_REVIEW",
        "review_status": "NEEDS_REVIEW",
        "flights": [
            ("AF 1089", "17 DEC 2024", "OTP", "CDG", "06:05", "08:25"),
            ("AF 0498", "17 DEC 2024", "CDG", "SXM", "10:40", "15:00"),
        ],
        "handwritten": {},
    },
    {
        "filename": "LoG_Kovalenko_Dmytro_Dec2024.pdf",
        "full_name": "KOVALENKO, DMYTRO",
        "position": "3rd Officer",
        "nationality": "Ukraine",
        "dob": "1991-05-14",
        "passport": "FP842910",
        "passport_exp": "2029-04-12",
        "cruise_line": "RCCL Cruises",
        "vessel": "Symphony of the Seas",
        "arrival": "2024-12-18",
        "embark": "2024-12-19",
        "hotel": "Holland House Beach Hotel",
        "reason": "EMBARKING",
        "transport": "DELISLE WALWYN",
        "issuer_address": "1050 Caribbean Way, Miami, FL 33132",
        "issuer_phone": "1721-5880073",
        "issuer_email": "portservicessxm@delislewalwyn.com",
        "ocr_status": "EXTRACTED",
        "review_status": "VERIFIED",
        "flights": [("KL 0785", "18 DEC 2024", "AMS", "SXM", "10:15", "14:20")],
        "handwritten": {},
    },
    {
        "filename": "LoG_Santos_Rafael_Dec2024.pdf",
        "full_name": "SANTOS, RAFAEL",
        "position": "Sous Chef",
        "nationality": "Philippines",
        "dob": "1988-11-03",
        "passport": "P6729104B",
        "passport_exp": "2030-08-22",
        "cruise_line": "Celebrity Cruises",
        "vessel": "Celebrity Apex",
        "arrival": "2024-12-18",
        "embark": "2024-12-19",
        "hotel": "Divi Little Bay Resort",
        "reason": "EMBARKING",
        "transport": "DELISLE WALWYN",
        "issuer_address": "1050 Caribbean Way, Miami, FL 33132",
        "issuer_phone": "1721-5889532",
        "issuer_email": "crewops@celebritycruises.example",
        "ocr_status": "EXTRACTED",
        "review_status": "APPROVED",
        "flights": [("AA 2219", "18 DEC 2024", "MIA", "SXM", "10:25", "13:45")],
        "handwritten": {},
    },
    {
        "filename": "LoG_Mendes_Lucas_Dec2024.pdf",
        "full_name": "MENDES, LUCAS",
        "position": "Assistant Provision Master",
        "nationality": "Brazil",
        "dob": "1994-08-22",
        "passport": "GG410982",
        "passport_exp": "2028-11-01",
        "cruise_line": "RCCL Cruises",
        "vessel": "Rhapsody of the Seas",
        "arrival": "2024-12-17",
        "embark": "2024-12-18",
        "hotel": "Oyster Bay Beach Resort",
        "reason": "EMBARKING",
        "transport": "DELISLE WALWYN",
        "issuer_address": "1050 Caribbean Way, Miami, FL 33132",
        "issuer_phone": "1721-5877636",
        "issuer_email": "portservicessxm@delislewalwyn.com",
        "ocr_status": "EXTRACTED",
        "review_status": "APPROVED",
        "flights": [("CM 0134", "17 DEC 2024", "PTY", "SXM", "11:40", "16:10")],
        "handwritten": {},
    },
    {
        "filename": "LoG_Ivanov_Sergei_Dec2024.pdf",
        "full_name": "IVANOV, SERGEI",
        "position": "Motorman",
        "nationality": "Ukraine",
        "dob": "1985-02-09",
        "passport": "",
        "passport_exp": "",
        "cruise_line": "RCCL Cruises",
        "vessel": "Rhapsody of the Seas",
        "arrival": "2024-12-17",
        "embark": "2024-12-18",
        "hotel": "Oyster Bay Beach Resort",
        "reason": "EMBARKING",
        "transport": "DELISLE WALWYN",
        "issuer_address": "1050 Caribbean Way, Miami, FL 33132",
        "issuer_phone": "1721-5877636",
        "issuer_email": "portservicessxm@delislewalwyn.com",
        "ocr_status": "NEEDS_REVIEW",
        "review_status": "NEEDS_REVIEW",
        "flights": [("AF 0498", "17 DEC 2024", "CDG", "SXM", "10:40", "15:00")],
        "handwritten": {"margin_note": "Verify passport copy at arrival gate"},
    },
    {
        "filename": "LoG_Reyes_Marco_Dec2024.pdf",
        "full_name": "REYES, MARCO",
        "position": "Stateroom Attendant",
        "nationality": "Philippines",
        "dob": "1993-07-19",
        "passport": "P8830129A",
        "passport_exp": "2031-02-10",
        "cruise_line": "RCCL Cruises",
        "vessel": "Symphony of the Seas",
        "arrival": "2024-12-19",
        "embark": "2024-12-20",
        "hotel": "Simpson Bay Resort",
        "reason": "EMBARKING",
        "transport": "DELISLE WALWYN",
        "issuer_address": "1050 Caribbean Way, Miami, FL 33132",
        "issuer_phone": "1721-5880073",
        "issuer_email": "portservicessxm@delislewalwyn.com",
        "ocr_status": "EXTRACTED",
        "review_status": "VERIFIED",
        "flights": [("DL 1842", "19 DEC 2024", "ATL", "SXM", "10:10", "14:55")],
        "handwritten": {},
    },
    {
        "filename": "LoG_Popescu_Andrei_Dec2024.pdf",
        "full_name": "POPESCU, ANDREI",
        "position": "Audio Visual Technician",
        "nationality": "Romania",
        "dob": "1990-01-30",
        "passport": "059281741",
        "passport_exp": "2029-09-15",
        "cruise_line": "Celebrity Cruises",
        "vessel": "Celebrity Apex",
        "arrival": "2024-12-19",
        "embark": "2024-12-20",
        "hotel": "Divi Little Bay Resort",
        "reason": "EMBARKING",
        "transport": "DELISLE WALWYN",
        "issuer_address": "1050 Caribbean Way, Miami, FL 33132",
        "issuer_phone": "1721-5889532",
        "issuer_email": "crewops@celebritycruises.example",
        "ocr_status": "EXTRACTED",
        "review_status": "APPROVED",
        "flights": [("AF 0498", "19 DEC 2024", "CDG", "SXM", "10:40", "15:00")],
        "handwritten": {},
    },
    {
        "filename": "LoG_Silva_Thiago_Dec2024.pdf",
        "full_name": "SILVA, THIAGO",
        "position": "Bar Server",
        "nationality": "Brazil",
        "dob": "1996-09-11",
        "passport": "FY910234",
        "passport_exp": "2030-05-03",
        "cruise_line": "RCCL Cruises",
        "vessel": "Symphony of the Seas",
        "arrival": "2024-12-20",
        "embark": "2024-12-21",
        "hotel": "Holland House Beach Hotel",
        "reason": "EMBARKING",
        "transport": "DELISLE WALWYN",
        "issuer_address": "1050 Caribbean Way, Miami, FL 33132",
        "issuer_phone": "1721-5880073",
        "issuer_email": "portservicessxm@delislewalwyn.com",
        "ocr_status": "EXTRACTED",
        "review_status": "VERIFIED",
        "flights": [("AA 2219", "20 DEC 2024", "MIA", "SXM", "10:25", "13:45")],
        "handwritten": {},
    },
    {
        "filename": "LoG_Nair_Arjun_Dec2024.pdf",
        "full_name": "NAIR, ARJUN",
        "position": "2nd Engineer",
        "nationality": "India",
        "dob": "1987-12-05",
        "passport": "Z4910283",
        "passport_exp": "2031-07-19",
        "cruise_line": "RCCL Cruises",
        "vessel": "Rhapsody of the Seas",
        "arrival": "2024-12-20",
        "embark": "2024-12-21",
        "hotel": "Oyster Bay Beach Resort",
        "reason": "EMBARKING",
        "transport": "DELISLE WALWYN",
        "issuer_address": "1050 Caribbean Way, Miami, FL 33132",
        "issuer_phone": "1721-5877636",
        "issuer_email": "portservicessxm@delislewalwyn.com",
        "ocr_status": "EXTRACTED",
        "review_status": "APPROVED",
        "flights": [("KL 0785", "20 DEC 2024", "AMS", "SXM", "10:15", "14:20")],
        "handwritten": {},
    },
    {
        "filename": "LoG_Chen_Wei_Dec2024.pdf",
        "full_name": "CHEN, WEI",
        "position": "Galley Steward",
        "nationality": "China",
        "dob": "1992-04-27",
        "passport": "EJ7731902",
        "passport_exp": "2029-12-14",
        "cruise_line": "Celebrity Cruises",
        "vessel": "Celebrity Apex",
        "arrival": "2024-12-21",
        "embark": "2024-12-22",
        "hotel": "Simpson Bay Resort",
        "reason": "EMBARKING",
        "transport": "DELISLE WALWYN",
        "issuer_address": "1050 Caribbean Way, Miami, FL 33132",
        "issuer_phone": "1721-5889532",
        "issuer_email": "crewops@celebritycruises.example",
        "ocr_status": "EXTRACTED",
        "review_status": "VERIFIED",
        "flights": [("DL 1842", "21 DEC 2024", "ATL", "SXM", "10:10", "14:55")],
        "handwritten": {},
    },
    {
        "filename": "LoG_Kumar_Rohit_Dec2024.pdf",
        "full_name": "KUMAR, ROHIT",
        "position": "Fitter",
        "nationality": "India",
        "dob": "1989-10-16",
        "passport": "V3019482",
        "passport_exp": "2028-06-30",
        "cruise_line": "RCCL Cruises",
        "vessel": "Rhapsody of the Seas",
        "arrival": "2024-12-21",
        "embark": "2024-12-22",
        "hotel": "Oyster Bay Beach Resort",
        "reason": "EMBARKING",
        "transport": "DELISLE WALWYN",
        "issuer_address": "1050 Caribbean Way, Miami, FL 33132",
        "issuer_phone": "1721-5877636",
        "issuer_email": "portservicessxm@delislewalwyn.com",
        "ocr_status": "EXTRACTED",
        "review_status": "VERIFIED",
        "flights": [("AF 0498", "21 DEC 2024", "CDG", "SXM", "10:40", "15:00")],
        "handwritten": {},
    },
    {
        "filename": "LoG_DelaCruz_Anna_Dec2024.pdf",
        "full_name": "DELA CRUZ, ANNA",
        "position": "Guest Relations Officer",
        "nationality": "Philippines",
        "dob": "1995-06-08",
        "passport": "P5120934C",
        "passport_exp": "2032-01-25",
        "cruise_line": "RCCL Cruises",
        "vessel": "Symphony of the Seas",
        "arrival": "2024-12-22",
        "embark": "2024-12-23",
        "hotel": "Holland House Beach Hotel",
        "reason": "EMBARKING",
        "transport": "DELISLE WALWYN",
        "issuer_address": "1050 Caribbean Way, Miami, FL 33132",
        "issuer_phone": "1721-5880073",
        "issuer_email": "portservicessxm@delislewalwyn.com",
        "ocr_status": "EXTRACTED",
        "review_status": "APPROVED",
        "flights": [("AA 2219", "22 DEC 2024", "MIA", "SXM", "10:25", "13:45")],
        "handwritten": {},
    },
]


def _make_demo_pdf(rec: dict) -> bytes:
    """Create a valid minimal single-page PDF summarizing the demo Letter of Guarantee."""
    lines = [
        "DELISLE WALWYN ST. MAARTEN B.V. - DEMO POC DOCUMENT",
        "LETTER OF GUARANTEE (SAMPLE RECORD - NOT A REAL SCAN)",
        "------------------------------------------------------------",
        f"Crew Member : {rec['full_name']}",
        f"Position    : {rec['position']}",
        f"Nationality : {rec['nationality']}",
        f"DOB         : {rec['dob'] or '[NOT EXTRACTED]'}",
        f"Passport #  : {rec['passport'] or '[NOT EXTRACTED]'}",
        f"Cruise Line : {rec['cruise_line']}",
        f"Vessel      : {rec['vessel']}",
        f"Arrival     : {rec['arrival']}",
        f"Embarkation : {rec['embark']}",
        f"Hotel       : {rec['hotel']}",
        f"Reason      : {rec['reason']}",
        f"Transport   : {rec['transport']}",
        "------------------------------------------------------------",
        "Flights:",
    ]
    for f in rec["flights"]:
        lines.append(f"  {f[0]}  {f[1]}  {f[2]} -> {f[3]}  {f[4]}-{f[5]}")
    lines.append("------------------------------------------------------------")
    lines.append("Transfer Contacts: Yukti Jagtiani (1721-5877636) / Marcia Foga (1721-5889532)")

    def esc(s: str) -> str:
        return s.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")

    stream_cmds = ["BT", "/F1 11 Tf", "48 760 Td", "16 TL"]
    for idx, line in enumerate(lines):
        if idx == 0:
            stream_cmds.append(f"({esc(line)}) Tj")
        else:
            stream_cmds.append(f"T* ({esc(line)}) Tj")
    stream_cmds.append("ET")
    stream = "\n".join(stream_cmds).encode("latin-1", errors="replace")

    objs = [
        b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
        b"2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
        b"3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n",
        b"4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>\nendobj\n",
        f"5 0 obj\n<< /Length {len(stream)} >>\nstream\n".encode("ascii") + stream + b"\nendstream\nendobj\n",
    ]

    out = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for obj in objs:
        offsets.append(len(out))
        out.extend(obj)
    xref_pos = len(out)
    out.extend(f"xref\n0 {len(offsets)}\n".encode("ascii"))
    out.extend(b"0000000000 65535 f \n")
    for off in offsets[1:]:
        out.extend(f"{off:010d} 00000 n \n".encode("ascii"))
    out.extend(
        f"trailer\n<< /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode("ascii")
    )
    return bytes(out)


def seed_database(conn: sqlite3.Connection) -> None:
    """Seed users, vessels, and clearly labelled demo records idempotently."""
    now = utc_now()
    STORAGE_DIR.mkdir(parents=True, exist_ok=True)

    # Users
    user_ids: dict[str, int] = {}
    for email, full_name, role, title, password in DEMO_USERS:
        row = conn.execute("SELECT id FROM users WHERE email = ? COLLATE NOCASE", (email,)).fetchone()
        if row:
            user_ids[role] = int(row["id"])
        else:
            cur = conn.execute(
                "INSERT INTO users (email, full_name, role, title, password_hash, is_active, created_at, updated_at) "
                "VALUES (?, ?, ?, ?, ?, 1, ?, ?)",
                (email, full_name, role, title, hash_password(password), now, now),
            )
            user_ids[role] = int(cur.lastrowid)

    # Only seed demo records if crew_records is completely empty
    existing_count = conn.execute("SELECT COUNT(*) FROM crew_records").fetchone()[0]
    if existing_count > 0:
        return

    vessel_ids: dict[str, int] = {}
    for name, cruise_line, imo, berth in DEMO_VESSELS:
        cur = conn.execute(
            "INSERT OR IGNORE INTO vessels (name, cruise_line, imo_number, berth_default, is_demo, created_at, updated_at) "
            "VALUES (?, ?, ?, ?, 1, ?, ?)",
            (name, cruise_line, imo, berth, now, now),
        )
        if cur.lastrowid:
            vessel_ids[name] = int(cur.lastrowid)
        else:
            vessel_ids[name] = int(conn.execute("SELECT id FROM vessels WHERE name = ?", (name,)).fetchone()["id"])

    coord_id = user_ids["coordinator"]
    reviewer_id = user_ids["reviewer"]

    for idx, rec in enumerate(DEMO_RECORDS):
        # Storage asset
        if rec.get("existing_storage") and (STORAGE_DIR / rec["existing_storage"]).exists():
            storage_key = rec["existing_storage"]
            file_bytes = (STORAGE_DIR / storage_key).read_bytes()
            mime_type = "image/png"
        else:
            storage_key = f"demo_{idx + 1:02d}_{rec['filename']}"
            file_bytes = _make_demo_pdf(rec)
            (STORAGE_DIR / storage_key).write_bytes(file_bytes)
            mime_type = "application/pdf"

        sha256 = hashlib.sha256(file_bytes).hexdigest()
        doc_stage = "NEEDS_REVIEW" if rec["review_status"] == "NEEDS_REVIEW" else "EXTRACTION_COMPLETED"

        # Realistic staggered timestamps in Dec 2024 for demo history
        ts = f"2024-12-{max(10, 17 - (idx % 6)):02d}T{9 + (idx % 8):02d}:{(idx * 7) % 60:02d}:00Z"

        doc_cur = conn.execute(
            """
            INSERT INTO documents (
                original_filename, storage_key, mime_type, file_size, sha256_hash,
                page_count, processing_status, uploaded_by_user_id, is_demo, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, 1, ?, ?)
            """,
            (rec["filename"], storage_key, mime_type, len(file_bytes), sha256, doc_stage, coord_id, ts, ts),
        )
        doc_id = int(doc_cur.lastrowid)

        header = {
            "letter_title": "Letter of Guarantee",
            "name": rec["full_name"],
            "position": rec["position"],
            "nationality": rec["nationality"],
            "date_of_birth": rec["dob"],
            "issuer_address": rec["issuer_address"],
            "issuer_phone": rec["issuer_phone"],
            "issuer_email": rec["issuer_email"],
            "hotel_details": rec["hotel"],
            "reason_for_stay": rec["reason"],
            "transportation": rec["transport"],
        }
        line_items = [
            {
                "Flight#": f[0],
                "Date": f[1],
                "From": f[2],
                "To": f[3],
                "Depart": f[4],
                "Arrive": f[5],
            }
            for f in rec["flights"]
        ]
        raw_sample = {
            "status": "success",
            "data": {
                "HeaderDetails": header,
                "LineItemDetails": line_items,
                "Handwritten": rec["handwritten"],
            },
        }
        conn.execute(
            """
            INSERT INTO extraction_results (
                document_id, provider, layout_id, api_status, raw_response_json,
                header_details_json, line_items_json, handwritten_json,
                confidence_json, processing_time_ms, is_demo, created_at
            ) VALUES (?, 'demo_seed', 'letter_of_guarantee', 'success', ?, ?, ?, ?, NULL, NULL, 1, ?)
            """,
            (doc_id, json.dumps(raw_sample), json.dumps(header), json.dumps(line_items), json.dumps(rec["handwritten"]), ts),
        )

        orig_snapshot = {
            "letter_title": "Letter of Guarantee",
            "full_name": rec["full_name"],
            "position": rec["position"],
            "nationality": rec["nationality"],
            "date_of_birth": rec["dob"],
            "passport_number": rec["passport"],
            "passport_expiration_date": rec["passport_exp"],
            "cruise_line": rec["cruise_line"],
            "vessel_name": rec["vessel"],
            "arrival_date": rec["arrival"],
            "embarkation_date": rec["embark"],
            "hotel_name": rec["hotel"],
            "reason_for_stay": rec["reason"],
            "transportation_provider": rec["transport"],
            "issuer_address": rec["issuer_address"],
            "issuer_phone": rec["issuer_phone"],
            "issuer_email": rec["issuer_email"],
        }
        field_meta = {
            k: {
                "status": "extracted" if v else "not_extracted",
                "original_value": v,
            }
            for k, v in orig_snapshot.items()
        }
        if rec["review_status"] in ("VERIFIED", "APPROVED"):
            for k, v in orig_snapshot.items():
                if v:
                    field_meta[k]["status"] = "verified"

        verified_by = reviewer_id if rec["review_status"] in ("VERIFIED", "APPROVED") else None
        approved_by = reviewer_id if rec["review_status"] == "APPROVED" else None

        rec_cur = conn.execute(
            """
            INSERT INTO crew_records (
                document_id, vessel_id, full_name, position, nationality, date_of_birth,
                passport_number, passport_expiration_date, cruise_line, vessel_name,
                arrival_date, embarkation_date, hotel_name, reason_for_stay,
                transportation_provider, letter_title, issuer_address, issuer_phone,
                issuer_email, enclosed_passport_copy, enclosed_travel_itinerary,
                enclosed_hotel_reservation, original_ocr_values_json, field_meta_json,
                handwritten_json, ocr_status, review_status, confidence_score,
                verified_by_user_id, verified_at, approved_by_user_id, approved_at,
                is_demo, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Letter of Guarantee', ?, ?, ?, 0, 0, 0, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, 1, ?, ?)
            """,
            (
                doc_id,
                vessel_ids[rec["vessel"]],
                rec["full_name"],
                rec["position"],
                rec["nationality"],
                rec["dob"],
                rec["passport"],
                rec["passport_exp"],
                rec["cruise_line"],
                rec["vessel"],
                rec["arrival"],
                rec["embark"],
                rec["hotel"],
                rec["reason"],
                rec["transport"],
                rec["issuer_address"],
                rec["issuer_phone"],
                rec["issuer_email"],
                json.dumps(orig_snapshot),
                json.dumps(field_meta),
                json.dumps(rec["handwritten"]),
                rec["ocr_status"],
                rec["review_status"],
                verified_by,
                ts if verified_by else None,
                approved_by,
                ts if approved_by else None,
                ts,
                ts,
            ),
        )
        record_id = int(rec_cur.lastrowid)

        for fi, f in enumerate(rec["flights"]):
            conn.execute(
                """
                INSERT INTO flight_details (
                    crew_record_id, flight_number, travel_date, origin, destination,
                    depart_time, arrive_time, source, sort_order, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, 'extracted', ?, ?, ?)
                """,
                (record_id, f[0], f[1], f[2], f[3], f[4], f[5], fi, ts, ts),
            )

        # Seed audit trail for each demo record
        conn.execute(
            "INSERT INTO audit_logs (entity_type, entity_id, action, actor_user_id, actor_name, new_value, comments, created_at) "
            "VALUES ('document', ?, 'DOCUMENT_UPLOADED', ?, 'Yukti Jagtiani', ?, 'Demo POC seed record', ?)",
            (doc_id, coord_id, rec["filename"], ts),
        )
        conn.execute(
            "INSERT INTO audit_logs (entity_type, entity_id, action, actor_user_id, actor_name, comments, created_at) "
            "VALUES ('document', ?, 'OCR_COMPLETED', NULL, 'Demo Seeder', 'Sample structure seeded for POC visualization (no live OCR call).', ?)",
            (doc_id, ts),
        )
        if rec["review_status"] in ("VERIFIED", "APPROVED"):
            conn.execute(
                "INSERT INTO review_history (crew_record_id, reviewer_user_id, reviewer_name, action, previous_status, new_status, comments, created_at) "
                "VALUES (?, ?, 'Marcia Foga', 'VERIFIED', 'EXTRACTED', 'VERIFIED', 'All mandatory fields verified against demo scan.', ?)",
                (record_id, reviewer_id, ts),
            )
            conn.execute(
                "INSERT INTO audit_logs (entity_type, entity_id, action, actor_user_id, actor_name, previous_value, new_value, comments, created_at) "
                "VALUES ('crew_record', ?, 'RECORD_VERIFIED', ?, 'Marcia Foga', 'EXTRACTED', 'VERIFIED', 'Demo verification event.', ?)",
                (record_id, reviewer_id, ts),
            )
        if rec["review_status"] == "APPROVED":
            conn.execute(
                "INSERT INTO review_history (crew_record_id, reviewer_user_id, reviewer_name, action, previous_status, new_status, comments, created_at) "
                "VALUES (?, ?, 'Marcia Foga', 'APPROVED', 'VERIFIED', 'APPROVED', 'Cleared for port immigration manifest (Demo POC).', ?)",
                (record_id, reviewer_id, ts),
            )
            conn.execute(
                "INSERT INTO audit_logs (entity_type, entity_id, action, actor_user_id, actor_name, previous_value, new_value, comments, created_at) "
                "VALUES ('crew_record', ?, 'RECORD_APPROVED', ?, 'Marcia Foga', 'VERIFIED', 'APPROVED', 'Demo approval event.', ?)",
                (record_id, reviewer_id, ts),
            )
