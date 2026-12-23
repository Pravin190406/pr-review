"""Threaded HTTP server exposing REST APIs and serving the modular frontend."""
from __future__ import annotations

import json
import mimetypes
import re
import traceback
from http import cookies
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, unquote, urlparse

from .auth import authenticate_user, create_session_token, get_user_by_id, has_role, verify_session_token
from .config import (
    ALLOWED_EXTENSIONS,
    EMPHAS_BASE_URL,
    EMPHAS_LAYOUT_ID,
    FRONTEND_DIR,
    HOST,
    MAX_UPLOAD_BYTES,
    PORT,
    SESSION_COOKIE_NAME,
    SESSION_TTL_SECONDS,
)
from .db import db_session, init_db
from .documents import (
    get_document_by_id,
    get_document_file_info,
    list_documents,
    run_extraction_for_document,
    save_uploaded_document,
)
from .emphas_client import EmphasAPIError, emphas_client
from .records import get_record_detail, list_records, update_record_draft
from .reports import export_records_csv, get_dashboard_summary, get_reports_summary
from .seed import seed_database
from .workflow import add_comment, approve_record, reject_record, reopen_record, verify_record

MAX_REQUEST_BODY = MAX_UPLOAD_BYTES + 2 * 1024 * 1024  # overhead for multipart headers


def _parse_multipart(content_type: str, body: bytes) -> tuple[dict[str, str], dict[str, tuple[str, bytes]]]:
    """Parse multipart/form-data body without deprecated cgi module."""
    m = re.search(r'boundary=(?:"([^"]+)"|([^;\s]+))', content_type, re.I)
    if not m:
        raise ValueError("Invalid multipart request: missing boundary.")
    boundary = (m.group(1) or m.group(2)).encode("latin-1")
    delimiter = b"--" + boundary
    parts = body.split(delimiter)
    fields: dict[str, str] = {}
    files: dict[str, tuple[str, bytes]] = {}

    for part in parts[1:]:
        if part.startswith(b"--"):
            break
        if part.startswith(b"\r\n"):
            part = part[2:]
        if part.endswith(b"\r\n"):
            part = part[:-2]
        sep = part.find(b"\r\n\r\n")
        if sep == -1:
            continue
        raw_headers = part[:sep].decode("utf-8", errors="replace")
        content = part[sep + 4 :]

        disp_match = re.search(r'Content-Disposition:.*?name="([^"]+)"(?:;\s*filename="([^"]*)")?', raw_headers, re.I | re.S)
        if not disp_match:
            continue
        name = disp_match.group(1)
        filename = disp_match.group(2)
        if filename is not None and filename != "":
            files[name] = (filename, content)
        else:
            fields[name] = content.decode("utf-8", errors="replace")
    return fields, files


def _compile_route(pattern: str) -> re.Pattern[str]:
    return re.compile(f"^{pattern}$")


class PortOCRHandler(BaseHTTPRequestHandler):
    server_version = "DelisleWalwynPortOCR/1.0"

    def log_message(self, format: str, *args: Any) -> None:
        # Safe logging: request line + status only, never log bodies/PII/tokens
        print(f"[HTTP] {self.address_string()} - {format % args}")

    def _send_security_headers(self) -> None:
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "SAMEORIGIN")
        self.send_header("Referrer-Policy", "same-origin")
        self.send_header("Cache-Control", "no-store")

    def _send_json(self, status: int, payload: Any, set_cookie: str | None = None, clear_cookie: bool = False) -> None:
        raw = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        if set_cookie:
            self.send_header(
                "Set-Cookie",
                f"{SESSION_COOKIE_NAME}={set_cookie}; HttpOnly; SameSite=Lax; Path=/; Max-Age={SESSION_TTL_SECONDS}",
            )
        if clear_cookie:
            self.send_header(
                "Set-Cookie",
                f"{SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0",
            )
        self._send_security_headers()
        self.end_headers()
        self.wfile.write(raw)

    def _send_error_json(self, status: int, message: str, code: str = "ERROR") -> None:
        self._send_json(status, {"error": message, "code": code})

    def _read_body(self) -> bytes:
        length_str = self.headers.get("Content-Length") or "0"
        try:
            length = int(length_str)
        except ValueError:
            raise ValueError("Invalid Content-Length header.")
        if length < 0:
            raise ValueError("Invalid Content-Length header.")
        if length > MAX_REQUEST_BODY:
            raise OverflowError("Request exceeds maximum allowed upload size (25 MB).")
        return self.rfile.read(length) if length > 0 else b""

    def _read_json(self) -> dict[str, Any]:
        raw = self._read_body()
        if not raw:
            return {}
        data = json.loads(raw.decode("utf-8"))
        if not isinstance(data, dict):
            raise ValueError("JSON body must be an object.")
        return data

    def _get_session_token(self) -> str | None:
        auth = self.headers.get("Authorization") or ""
        if auth.lower().startswith("bearer "):
            return auth[7:].strip()
        raw_cookie = self.headers.get("Cookie")
        if raw_cookie:
            jar = cookies.SimpleCookie()
            try:
                jar.load(raw_cookie)
                if SESSION_COOKIE_NAME in jar:
                    return jar[SESSION_COOKIE_NAME].value
            except Exception:
                return None
        return None

    def _require_auth(self, conn) -> dict[str, Any] | None:
        token = self._get_session_token()
        payload = verify_session_token(token or "")
        if not payload:
            self._send_error_json(401, "Authentication required. Please sign in.", "UNAUTHORIZED")
            return None
        user = get_user_by_id(conn, int(payload["sub"]))
        if not user:
            self._send_error_json(401, "Session is no longer valid.", "UNAUTHORIZED")
            return None
        return user

    def _query_params(self) -> dict[str, str]:
        parsed = urlparse(self.path)
        qs = parse_qs(parsed.query)
        return {k: v[0] for k, v in qs.items() if v}

    def _serve_static(self, path: str) -> None:
        clean = unquote(path).lstrip("/")
        if not clean:
            clean = "index.html"
        target = (FRONTEND_DIR / clean).resolve()
        if not str(target).startswith(str(FRONTEND_DIR.resolve())) or not target.is_file():
            # SPA fallback for client routes
            if "." not in Path(clean).name:
                target = FRONTEND_DIR / "index.html"
            else:
                self._send_error_json(404, "Asset not found.", "NOT_FOUND")
                return
        data = target.read_bytes()
        ctype = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
        if target.suffix == ".js":
            ctype = "application/javascript; charset=utf-8"
        elif target.suffix == ".css":
            ctype = "text/css; charset=utf-8"
        elif target.suffix == ".html":
            ctype = "text/html; charset=utf-8"
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self._send_security_headers()
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path
        if not path.startswith("/api/"):
            self._serve_static(path)
            return

        params = self._query_params()
        try:
            with db_session() as conn:
                if path == "/api/health":
                    self._send_json(200, {"status": "ok"})
                    return

                if path == "/api/auth/me":
                    user = self._require_auth(conn)
                    if user:
                        self._send_json(200, {"user": user})
                    return

                user = self._require_auth(conn)
                if not user:
                    return

                if path == "/api/dashboard/summary":
                    self._send_json(200, get_dashboard_summary(conn))
                    return

                if path == "/api/documents":
                    limit = int(params.get("limit") or "50")
                    self._send_json(200, {"items": list_documents(conn, limit)})
                    return

                m = re.match(r"^/api/documents/(\d+)$", path)
                if m:
                    doc = get_document_by_id(conn, int(m.group(1)))
                    if not doc:
                        self._send_error_json(404, "Document not found.", "NOT_FOUND")
                        return
                    self._send_json(200, {"document": doc})
                    return

                m = re.match(r"^/api/documents/(\d+)/file$", path)
                if m:
                    info = get_document_file_info(conn, int(m.group(1)))
                    if not info:
                        self._send_error_json(404, "Original document file not found.", "NOT_FOUND")
                        return
                    fpath, orig_name, mime = info
                    raw = fpath.read_bytes()
                    disposition = "attachment" if params.get("download") == "1" else "inline"
                    self.send_response(200)
                    self.send_header("Content-Type", mime)
                    self.send_header("Content-Length", str(len(raw)))
                    self.send_header("Content-Disposition", f'{disposition}; filename="{orig_name}"')
                    self._send_security_headers()
                    self.end_headers()
                    self.wfile.write(raw)
                    return

                if path == "/api/records":
                    self._send_json(200, list_records(conn, params))
                    return

                m = re.match(r"^/api/records/(\d+)$", path)
                if m:
                    detail = get_record_detail(conn, int(m.group(1)))
                    if not detail:
                        self._send_error_json(404, "Record not found.", "NOT_FOUND")
                        return
                    self._send_json(200, detail)
                    return

                m = re.match(r"^/api/records/(\d+)/audit$", path)
                if m:
                    detail = get_record_detail(conn, int(m.group(1)))
                    if not detail:
                        self._send_error_json(404, "Record not found.", "NOT_FOUND")
                        return
                    self._send_json(200, {"audit_logs": detail["audit_logs"], "review_history": detail["review_history"]})
                    return

                if path == "/api/vessels":
                    rows = conn.execute(
                        """
                        SELECT v.id, v.name, v.cruise_line, v.imo_number, v.berth_default, v.is_demo,
                               COUNT(r.id) AS total_records,
                               SUM(CASE WHEN r.review_status = 'NEEDS_REVIEW' THEN 1 ELSE 0 END) AS needs_review,
                               SUM(CASE WHEN r.review_status = 'VERIFIED' THEN 1 ELSE 0 END) AS verified,
                               SUM(CASE WHEN r.review_status = 'APPROVED' THEN 1 ELSE 0 END) AS approved
                        FROM vessels v
                        LEFT JOIN crew_records r ON r.vessel_id = v.id
                        GROUP BY v.id
                        ORDER BY v.name ASC
                        """
                    ).fetchall()
                    self._send_json(200, {"items": [dict(r) for r in rows]})
                    return

                if path == "/api/reports/summary":
                    self._send_json(200, get_reports_summary(conn, params))
                    return

                if path == "/api/reports/export":
                    csv_data = export_records_csv(conn, params)
                    raw = csv_data.encode("utf-8-sig")
                    self.send_response(200)
                    self.send_header("Content-Type", "text/csv; charset=utf-8")
                    self.send_header("Content-Disposition", 'attachment; filename="delisle_walwyn_port_ocr_records.csv"')
                    self.send_header("Content-Length", str(len(raw)))
                    self._send_security_headers()
                    self.end_headers()
                    self.wfile.write(raw)
                    return

                if path == "/api/settings":
                    users = []
                    if has_role(user, {"admin"}):
                        users = [
                            dict(r)
                            for r in conn.execute(
                                "SELECT id, email, full_name, role, title, is_active, created_at FROM users ORDER BY id"
                            ).fetchall()
                        ]
                    self._send_json(
                        200,
                        {
                            "ocr_api": emphas_client.get_status(),
                            "upload_rules": {
                                "allowed_extensions": sorted(ALLOWED_EXTENSIONS),
                                "max_size_mb": MAX_UPLOAD_BYTES // (1024 * 1024),
                            },
                            "current_user": user,
                            "users": users,
                        },
                    )
                    return

                if path == "/api/notifications":
                    # Operational alerts derived from real DB state
                    rows = conn.execute(
                        """
                        SELECT r.id AS record_id, r.full_name, r.vessel_name, r.review_status, r.updated_at, d.original_filename
                        FROM crew_records r
                        JOIN documents d ON d.id = r.document_id
                        WHERE r.review_status IN ('NEEDS_REVIEW', 'FAILED')
                        ORDER BY r.updated_at DESC
                        LIMIT 10
                        """
                    ).fetchall()
                    self._send_json(200, {"items": [dict(r) for r in rows]})
                    return

                self._send_error_json(404, "Endpoint not found.", "NOT_FOUND")
        except Exception:
            traceback.print_exc()
            self._send_error_json(500, "An internal server error occurred.", "SERVER_ERROR")

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path
        try:
            with db_session() as conn:
                if path == "/api/auth/login":
                    body = self._read_json()
                    user = authenticate_user(conn, str(body.get("email") or ""), str(body.get("password") or ""))
                    if not user:
                        self._send_error_json(401, "Invalid email or password.", "INVALID_CREDENTIALS")
                        return
                    token = create_session_token(user)
                    self._send_json(200, {"user": user, "token_type": "bearer"}, set_cookie=token)
                    return

                if path == "/api/auth/logout":
                    self._send_json(200, {"ok": True}, clear_cookie=True)
                    return

                user = self._require_auth(conn)
                if not user:
                    return

                if path == "/api/documents/upload":
                    ct = self.headers.get("Content-Type") or ""
                    if "multipart/form-data" not in ct.lower():
                        self._send_error_json(400, "Expected multipart/form-data upload.", "INVALID_REQUEST")
                        return
                    raw_body = self._read_body()
                    fields, files = _parse_multipart(ct, raw_body)
                    if "file" not in files:
                        self._send_error_json(400, "No file field provided.", "FILE_MISSING")
                        return
                    filename, file_bytes = files["file"]
                    allow_dup = fields.get("allow_duplicate", "").lower() in ("1", "true", "yes")
                    auto_extract = fields.get("auto_extract", "true").lower() not in ("0", "false", "no")

                    try:
                        saved = save_uploaded_document(conn, filename, file_bytes, user, allow_duplicate=allow_dup)
                    except ValueError as exc:
                        self._send_error_json(400, str(exc), "VALIDATION_ERROR")
                        return

                    if saved.get("duplicate_warning"):
                        self._send_json(409, saved)
                        return

                    if auto_extract:
                        conn.commit()
                        extraction = run_extraction_for_document(conn, saved["document_id"], user)
                        self._send_json(201, {**saved, "extraction": extraction})
                        return

                    self._send_json(201, saved)
                    return

                m = re.match(r"^/api/documents/(\d+)/extract$", path)
                if m:
                    try:
                        result = run_extraction_for_document(conn, int(m.group(1)), user)
                    except ValueError as exc:
                        self._send_error_json(404, str(exc), "NOT_FOUND")
                        return
                    self._send_json(200 if result["success"] else 502, result)
                    return

                if path == "/api/settings/test-emphas":
                    try:
                        emphas_client.get_token(force_refresh=True)
                        self._send_json(200, {"connected": True, "message": "Emphas session token acquired successfully.", "status": emphas_client.get_status()})
                    except EmphasAPIError as exc:
                        self._send_json(502, {"connected": False, "code": exc.code, "message": exc.message, "status": emphas_client.get_status()})
                    return

                m = re.match(r"^/api/records/(\d+)/verify$", path)
                if m:
                    body = self._read_json()
                    res = verify_record(conn, int(m.group(1)), user, str(body.get("comments") or ""))
                    self._send_json(200, res)
                    return

                m = re.match(r"^/api/records/(\d+)/approve$", path)
                if m:
                    body = self._read_json()
                    res = approve_record(
                        conn,
                        int(m.group(1)),
                        user,
                        str(body.get("comments") or ""),
                        override=bool(body.get("override")),
                        override_reason=str(body.get("override_reason") or ""),
                    )
                    self._send_json(200, res)
                    return

                m = re.match(r"^/api/records/(\d+)/reject$", path)
                if m:
                    body = self._read_json()
                    res = reject_record(conn, int(m.group(1)), user, str(body.get("comments") or body.get("reason") or ""))
                    self._send_json(200, res)
                    return

                m = re.match(r"^/api/records/(\d+)/reopen$", path)
                if m:
                    body = self._read_json()
                    res = reopen_record(conn, int(m.group(1)), user, str(body.get("comments") or ""))
                    self._send_json(200, res)
                    return

                m = re.match(r"^/api/records/(\d+)/comments$", path)
                if m:
                    body = self._read_json()
                    res = add_comment(conn, int(m.group(1)), user, str(body.get("comment") or body.get("comments") or ""))
                    self._send_json(200, res)
                    return

                self._send_error_json(404, "Endpoint not found.", "NOT_FOUND")
        except OverflowError as exc:
            self._send_error_json(413, str(exc), "FILE_TOO_LARGE")
        except PermissionError as exc:
            self._send_error_json(403, str(exc), "FORBIDDEN")
        except ValueError as exc:
            self._send_error_json(400, str(exc), "VALIDATION_ERROR")
        except json.JSONDecodeError:
            self._send_error_json(400, "Invalid JSON payload.", "INVALID_JSON")
        except Exception:
            traceback.print_exc()
            self._send_error_json(500, "An internal server error occurred.", "SERVER_ERROR")

    def do_PATCH(self) -> None:
        parsed = urlparse(self.path)
        m = re.match(r"^/api/records/(\d+)$", parsed.path)
        if not m:
            self._send_error_json(404, "Endpoint not found.", "NOT_FOUND")
            return
        try:
            with db_session() as conn:
                user = self._require_auth(conn)
                if not user:
                    return
                body = self._read_json()
                res = update_record_draft(conn, int(m.group(1)), body, user)
                self._send_json(200, res)
        except PermissionError as exc:
            self._send_error_json(403, str(exc), "FORBIDDEN")
        except ValueError as exc:
            self._send_error_json(400, str(exc), "VALIDATION_ERROR")
        except json.JSONDecodeError:
            self._send_error_json(400, "Invalid JSON payload.", "INVALID_JSON")
        except Exception:
            traceback.print_exc()
            self._send_error_json(500, "An internal server error occurred.", "SERVER_ERROR")


def create_server(host: str = HOST, port: int = PORT) -> ThreadingHTTPServer:
    init_db()
    with db_session() as conn:
        seed_database(conn)
    return ThreadingHTTPServer((host, port), PortOCRHandler)


def run_server(host: str = HOST, port: int = PORT) -> None:
    srv = create_server(host, port)
    print(f"Delisle Walwyn Port OCR server running at http://{host}:{port}")
    print(f"Emphas OCR Base URL: {EMPHAS_BASE_URL} (layout_id={EMPHAS_LAYOUT_ID})")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down server...")
    finally:
        srv.server_close()
