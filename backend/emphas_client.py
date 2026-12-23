"""Backend-only client for the Emphas Document Extraction API.

Implements the exact documented contract:
  1. POST {base_url}/assign_token_session  (no auth header, no body; 30-min token)
  2. POST {base_url}/file_upload           (Authorization: Bearer <token>,
                                             multipart/form-data fields:
                                             file, file_name, layout_id)

Access tokens stay strictly in server memory and are never returned to clients or logged.
"""
from __future__ import annotations

import json
import mimetypes
import threading
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path
from typing import Any

from .config import (
    EMPHAS_BASE_URL,
    EMPHAS_LAYOUT_ID,
    EMPHAS_TIMEOUT_SECONDS,
    EMPHAS_TOKEN_REFRESH_MARGIN_SECONDS,
    EMPHAS_TOKEN_TTL_SECONDS,
)


class EmphasAPIError(Exception):
    """Structured error raised when Emphas OCR calls fail."""

    def __init__(self, code: str, message: str, status_code: int | None = None, retryable: bool = False):
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code
        self.retryable = retryable


def _extract_token_from_response(payload: Any) -> str | None:
    """Extract bearer token from assign_token_session JSON response."""
    if isinstance(payload, str) and payload.strip():
        return payload.strip()
    if not isinstance(payload, dict):
        return None
    for key in ("access_token", "token", "session_token", "auth_token"):
        val = payload.get(key)
        if isinstance(val, str) and val.strip():
            return val.strip()
    data = payload.get("data")
    if isinstance(data, dict):
        for key in ("access_token", "token", "session_token", "auth_token"):
            val = data.get(key)
            if isinstance(val, str) and val.strip():
                return val.strip()
    return None


def _build_multipart_body(fields: list[tuple[str, str]], file_field: str, file_name: str, file_bytes: bytes, content_type: str) -> tuple[bytes, str]:
    """Encode RFC 7578 multipart/form-data payload and return (body, boundary)."""
    boundary = f"----PortOCRBoundary{uuid.uuid4().hex}"
    parts: list[bytes] = []
    for name, value in fields:
        parts.append(f"--{boundary}\r\n".encode("utf-8"))
        parts.append(f'Content-Disposition: form-data; name="{name}"\r\n\r\n'.encode("utf-8"))
        parts.append(str(value).encode("utf-8"))
        parts.append(b"\r\n")

    safe_name = file_name.replace('"', "").replace("\r", "").replace("\n", "")
    parts.append(f"--{boundary}\r\n".encode("utf-8"))
    parts.append(
        f'Content-Disposition: form-data; name="{file_field}"; filename="{safe_name}"\r\n'.encode("utf-8")
    )
    parts.append(f"Content-Type: {content_type}\r\n\r\n".encode("utf-8"))
    parts.append(file_bytes)
    parts.append(b"\r\n")
    parts.append(f"--{boundary}--\r\n".encode("utf-8"))
    return b"".join(parts), boundary


class EmphasClient:
    """Thread-safe Emphas OCR client with 30-minute server-side token cache."""

    def __init__(
        self,
        base_url: str = EMPHAS_BASE_URL,
        layout_id: str = EMPHAS_LAYOUT_ID,
        timeout: int = EMPHAS_TIMEOUT_SECONDS,
        opener=None,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.layout_id = layout_id
        self.timeout = timeout
        self._opener = opener or urllib.request.urlopen
        self._lock = threading.Lock()
        self._cached_token: str | None = None
        self._token_obtained_at: float = 0.0
        self._token_expires_at: float = 0.0
        self._last_error: str | None = None

    def get_status(self) -> dict[str, Any]:
        """Return safe connectivity/token status without exposing token contents."""
        with self._lock:
            now = time.time()
            has_valid = bool(self._cached_token and now < self._token_expires_at)
            remaining = max(0, int(self._token_expires_at - now)) if has_valid else 0
            return {
                "base_url": self.base_url,
                "layout_id": self.layout_id,
                "token_cached": has_valid,
                "token_ttl_remaining_seconds": remaining,
                "token_validity_minutes": EMPHAS_TOKEN_TTL_SECONDS // 60,
                "last_error": self._last_error,
            }

    def _invalidate_token(self) -> None:
        with self._lock:
            self._cached_token = None
            self._token_obtained_at = 0.0
            self._token_expires_at = 0.0

    def get_token(self, force_refresh: bool = False) -> str:
        """Return cached valid token or call POST /assign_token_session."""
        with self._lock:
            now = time.time()
            if (
                not force_refresh
                and self._cached_token
                and now < (self._token_expires_at - EMPHAS_TOKEN_REFRESH_MARGIN_SECONDS)
            ):
                return self._cached_token

        url = f"{self.base_url}/assign_token_session"
        req = urllib.request.Request(url, method="POST", data=b"")
        try:
            with self._opener(req, timeout=self.timeout) as resp:
                raw_text = resp.read().decode("utf-8", errors="replace")
        except urllib.error.HTTPError as exc:
            msg = f"Emphas token authentication failed (HTTP {exc.code})."
            with self._lock:
                self._last_error = msg
            raise EmphasAPIError("AUTH_FAILED", msg, status_code=exc.code, retryable=exc.code >= 500) from exc
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            msg = f"Unable to reach Emphas OCR service at {self.base_url}: {getattr(exc, 'reason', exc)}"
            with self._lock:
                self._last_error = msg
            raise EmphasAPIError("API_UNAVAILABLE", msg, retryable=True) from exc

        try:
            payload = json.loads(raw_text)
        except json.JSONDecodeError:
            payload = raw_text.strip()

        token = _extract_token_from_response(payload)
        if not token:
            msg = "Emphas token endpoint returned an unexpected response without an access token."
            with self._lock:
                self._last_error = msg
            raise EmphasAPIError("INVALID_TOKEN_RESPONSE", msg, retryable=False)

        with self._lock:
            now = time.time()
            self._cached_token = token
            self._token_obtained_at = now
            self._token_expires_at = now + EMPHAS_TOKEN_TTL_SECONDS
            self._last_error = None
        return token

    def extract_document(self, file_path: Path, original_filename: str, mime_type: str | None = None, on_stage=None) -> dict[str, Any]:
        """Upload a document to Emphas /file_upload and return normalized result."""
        if not file_path.exists():
            raise EmphasAPIError("FILE_NOT_FOUND", "Original document file could not be found on server.", retryable=False)

        file_bytes = file_path.read_bytes()
        resolved_mime = mime_type or mimetypes.guess_type(original_filename)[0] or "application/octet-stream"

        started = time.perf_counter()
        attempts = 0
        last_auth_error: EmphasAPIError | None = None

        while attempts < 2:
            attempts += 1
            if on_stage:
                on_stage("AUTHENTICATING")
            token = self.get_token(force_refresh=(attempts > 1))

            if on_stage:
                on_stage("EXTRACTING")

            body, boundary = _build_multipart_body(
                fields=[
                    ("layout_id", self.layout_id),
                    ("file_name", original_filename),
                ],
                file_field="file",
                file_name=original_filename,
                file_bytes=file_bytes,
                content_type=resolved_mime,
            )
            url = f"{self.base_url}/file_upload"
            req = urllib.request.Request(
                url,
                data=body,
                method="POST",
                headers={
                    "Authorization": f"Bearer {token}",
                    "Content-Type": f"multipart/form-data; boundary={boundary}",
                    "Accept": "application/json",
                },
            )
            try:
                with self._opener(req, timeout=self.timeout) as resp:
                    raw_text = resp.read().decode("utf-8", errors="replace")
            except urllib.error.HTTPError as exc:
                if exc.code == 401 and attempts == 1:
                    self._invalidate_token()
                    last_auth_error = EmphasAPIError(
                        "TOKEN_EXPIRED",
                        "Emphas access token was rejected or expired; retry exhausted.",
                        status_code=401,
                        retryable=True,
                    )
                    continue
                msg = f"Emphas OCR extraction failed (HTTP {exc.code})."
                if exc.code == 401:
                    msg = "Emphas API rejected the session token (HTTP 401 Unauthorized)."
                elif exc.code == 400:
                    msg = f"Emphas API rejected the upload request (HTTP 400). Verify layout_id='{self.layout_id}' and file format."
                with self._lock:
                    self._last_error = msg
                raise EmphasAPIError(
                    "EXTRACTION_FAILED", msg, status_code=exc.code, retryable=exc.code >= 500
                ) from exc
            except (urllib.error.URLError, TimeoutError, OSError) as exc:
                msg = f"Emphas OCR service is unavailable or timed out: {getattr(exc, 'reason', exc)}"
                with self._lock:
                    self._last_error = msg
                raise EmphasAPIError("API_UNAVAILABLE", msg, retryable=True) from exc

            elapsed_ms = int((time.perf_counter() - started) * 1000)
            if not raw_text.strip():
                raise EmphasAPIError("EMPTY_RESPONSE", "Emphas OCR API returned an empty response.", retryable=True)

            try:
                parsed = json.loads(raw_text)
            except json.JSONDecodeError as exc:
                raise EmphasAPIError(
                    "INVALID_RESPONSE", "Emphas OCR API returned invalid JSON.", retryable=True
                ) from exc

            if not isinstance(parsed, dict):
                raise EmphasAPIError(
                    "INVALID_RESPONSE", "Emphas OCR API response must be a JSON object.", retryable=False
                )

            api_status = str(parsed.get("status") or "").lower()
            data = parsed.get("data")
            if api_status != "success" or not isinstance(data, dict):
                err_detail = parsed.get("message") or parsed.get("error") or f"Unexpected status '{parsed.get('status')}'."
                raise EmphasAPIError("EXTRACTION_FAILED", f"Emphas OCR extraction did not succeed: {err_detail}", retryable=False)

            header = data.get("HeaderDetails") if isinstance(data.get("HeaderDetails"), dict) else {}
            line_items = data.get("LineItemDetails") if isinstance(data.get("LineItemDetails"), list) else []
            handwritten = data.get("Handwritten") if isinstance(data.get("Handwritten"), dict) else {}

            # Only capture confidence if API genuinely returns a confidence property
            confidence = data.get("confidence") if isinstance(data.get("confidence"), (dict, int, float)) else None

            with self._lock:
                self._last_error = None

            return {
                "api_status": "success",
                "raw_response": parsed,
                "header_details": header,
                "line_items": line_items,
                "handwritten": handwritten,
                "confidence": confidence,
                "processing_time_ms": elapsed_ms,
            }

        raise last_auth_error or EmphasAPIError("TOKEN_EXPIRED", "Emphas authentication failed after token refresh.")


# Singleton client used by the server
emphas_client = EmphasClient()


def map_header_to_record_fields(header: dict[str, Any]) -> dict[str, str]:
    """Map documented Emphas HeaderDetails keys onto crew_records columns."""
    def _s(key: str) -> str:
        val = header.get(key)
        return str(val).strip() if val is not None else ""

    return {
        "letter_title": _s("letter_title") or "Letter of Guarantee",
        "full_name": _s("name"),
        "position": _s("position"),
        "nationality": _s("nationality"),
        "date_of_birth": _s("date_of_birth"),
        "passport_number": _s("passport_number"),  # only if API supplies it
        "passport_expiration_date": _s("passport_expiration_date"),  # only if API supplies it
        "cruise_line": _s("cruise_line"),
        "vessel_name": _s("vessel_name"),
        "arrival_date": _s("arrival_date"),
        "embarkation_date": _s("embarkation_date"),
        "hotel_name": _s("hotel_details"),
        "reason_for_stay": _s("reason_for_stay"),
        "transportation_provider": _s("transportation"),
        "issuer_address": _s("issuer_address"),
        "issuer_phone": _s("issuer_phone"),
        "issuer_email": _s("issuer_email"),
    }


def map_line_items_to_flights(line_items: list[dict[str, Any]]) -> list[dict[str, str]]:
    """Map documented Emphas LineItemDetails objects onto flight_details rows."""
    flights: list[dict[str, str]] = []
    for item in line_items:
        if not isinstance(item, dict):
            continue
        flights.append(
            {
                "flight_number": str(item.get("Flight#") or item.get("flight_number") or "").strip(),
                "travel_date": str(item.get("Date") or item.get("date") or "").strip(),
                "origin": str(item.get("From") or item.get("from") or "").strip(),
                "destination": str(item.get("To") or item.get("to") or "").strip(),
                "depart_time": str(item.get("Depart") or item.get("depart") or "").strip(),
                "arrive_time": str(item.get("Arrive") or item.get("arrive") or "").strip(),
            }
        )
    return flights
