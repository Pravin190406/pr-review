"""Smart Validation Engine for Letter of Guarantee crew records."""
from __future__ import annotations

import re
from datetime import datetime
from typing import Any

MANDATORY_FIELDS: list[tuple[str, str]] = [
    ("full_name", "Full Name"),
    ("position", "Position"),
    ("nationality", "Nationality"),
    ("date_of_birth", "Date of Birth"),
    ("passport_number", "Passport Number"),
    ("passport_expiration_date", "Passport Expiration Date"),
    ("vessel_name", "Vessel Name"),
    ("arrival_date", "Arrival Date"),
    ("embarkation_date", "Joining / Embarkation Date"),
]

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
DATE_FORMATS = (
    "%Y-%m-%d",
    "%d %b %Y",
    "%d %B %Y",
    "%d-%m-%Y",
    "%d/%m/%Y",
    "%m/%d/%Y",
    "%Y/%m/%d",
    "%d %b %Y %H:%M",
)


def parse_flexible_date(raw: str) -> datetime | None:
    text = (raw or "").strip()
    if not text:
        return None
    # Handle strings like "17 Dec 2024 15:00" or "DEC 17, 2024"
    normalized = re.sub(r"\s+", " ", text.replace(",", " ")).strip()
    for fmt in DATE_FORMATS:
        try:
            return datetime.strptime(normalized, fmt)
        except ValueError:
            continue
    # Try "MMM DD YYYY"
    for fmt in ("%b %d %Y", "%B %d %Y"):
        try:
            return datetime.strptime(normalized, fmt)
        except ValueError:
            continue
    return None


def validate_record(
    record: dict[str, Any],
    flights: list[dict[str, Any]],
    field_meta: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Validate a crew record and its flight legs.

    Returns structured issues, per-field status, and whether approval is permitted.
    """
    issues: list[dict[str, str]] = []
    field_statuses: dict[str, str] = {}
    meta = field_meta or {}

    def _status_for(field: str, value: str) -> str:
        if not value.strip():
            return "missing"
        entry = meta.get(field) or {}
        src = entry.get("status")
        if src in ("verified", "manually_entered", "corrected", "extracted"):
            return src
        return "extracted"

    # 1. Mandatory fields
    for field, label in MANDATORY_FIELDS:
        val = str(record.get(field) or "").strip()
        if not val:
            issues.append(
                {
                    "field": field,
                    "severity": "error",
                    "code": "REQUIRED_MISSING",
                    "message": f"{label} is required.",
                }
            )
            field_statuses[field] = "missing"
        else:
            field_statuses[field] = _status_for(field, val)

    # 2. Date format checks
    parsed_dates: dict[str, datetime] = {}
    for df, label in (
        ("date_of_birth", "Date of Birth"),
        ("passport_expiration_date", "Passport Expiration Date"),
        ("arrival_date", "Arrival Date"),
        ("embarkation_date", "Joining / Embarkation Date"),
    ):
        val = str(record.get(df) or "").strip()
        if val:
            dt = parse_flexible_date(val)
            if not dt:
                issues.append(
                    {
                        "field": df,
                        "severity": "error",
                        "code": "INVALID_DATE",
                        "message": f"{label} has an unrecognized date format (use YYYY-MM-DD or DD Mon YYYY).",
                    }
                )
                field_statuses[df] = "needs_correction"
            else:
                parsed_dates[df] = dt

    if "passport_expiration_date" in parsed_dates and "embarkation_date" in parsed_dates:
        if parsed_dates["passport_expiration_date"] < parsed_dates["embarkation_date"]:
            issues.append(
                {
                    "field": "passport_expiration_date",
                    "severity": "error",
                    "code": "PASSPORT_EXPIRED",
                    "message": "Passport expires before the embarkation date.",
                }
            )
            field_statuses["passport_expiration_date"] = "needs_correction"

    if "arrival_date" in parsed_dates and "embarkation_date" in parsed_dates:
        if parsed_dates["arrival_date"].date() > parsed_dates["embarkation_date"].date():
            issues.append(
                {
                    "field": "arrival_date",
                    "severity": "warning",
                    "code": "ARRIVAL_AFTER_EMBARK",
                    "message": "Arrival date is after the embarkation date.",
                }
            )

    # 3. Email format check
    issuer_email = str(record.get("issuer_email") or "").strip()
    if issuer_email:
        if not EMAIL_RE.match(issuer_email):
            issues.append(
                {
                    "field": "issuer_email",
                    "severity": "error",
                    "code": "INVALID_EMAIL",
                    "message": "Issuer Email format is invalid.",
                }
            )
            field_statuses["issuer_email"] = "needs_correction"
        else:
            field_statuses["issuer_email"] = _status_for("issuer_email", issuer_email)
    else:
        field_statuses["issuer_email"] = "not_extracted"

    # Optional text fields status
    for opt in (
        "cruise_line",
        "hotel_name",
        "reason_for_stay",
        "transportation_provider",
        "issuer_address",
        "issuer_phone",
    ):
        val = str(record.get(opt) or "").strip()
        field_statuses[opt] = _status_for(opt, val) if val else "not_extracted"

    # 4. Flight leg checks
    if not flights:
        issues.append(
            {
                "field": "flights",
                "severity": "warning",
                "code": "NO_FLIGHTS",
                "message": "No flight legs recorded.",
            }
        )
    else:
        for idx, leg in enumerate(flights, start=1):
            missing_cols = [
                label
                for key, label in (
                    ("flight_number", "Flight #"),
                    ("travel_date", "Date"),
                    ("origin", "From"),
                    ("destination", "To"),
                    ("depart_time", "Depart"),
                    ("arrive_time", "Arrive"),
                )
                if not str(leg.get(key) or "").strip()
            ]
            if missing_cols:
                issues.append(
                    {
                        "field": f"flights.{idx - 1}",
                        "severity": "warning",
                        "code": "INCOMPLETE_FLIGHT",
                        "message": f"Flight leg {idx} is missing: {', '.join(missing_cols)}.",
                    }
                )

    # 5. Handwritten check note
    hw = record.get("handwritten")
    has_handwritten = isinstance(hw, dict) and len(hw) > 0
    if has_handwritten:
        issues.append(
            {
                "field": "handwritten",
                "severity": "warning",
                "code": "HANDWRITTEN_DETECTED",
                "message": "Handwritten content detected — manual verification recommended.",
            }
        )

    errors = [i for i in issues if i["severity"] == "error"]
    warnings = [i for i in issues if i["severity"] == "warning"]

    return {
        "valid_for_approval": len(errors) == 0,
        "error_count": len(errors),
        "warning_count": len(warnings),
        "issues": issues,
        "field_statuses": field_statuses,
        "has_handwritten": has_handwritten,
    }
