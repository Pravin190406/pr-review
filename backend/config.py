"""Application configuration with safe environment overrides."""
from __future__ import annotations

import os
import secrets
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = Path(os.environ.get("PORT_OCR_DATA_DIR", BASE_DIR / "data"))
STORAGE_DIR = Path(os.environ.get("PORT_OCR_STORAGE_DIR", BASE_DIR / "storage" / "documents"))
FRONTEND_DIR = BASE_DIR / "frontend"
DB_PATH = Path(os.environ.get("PORT_OCR_DB_PATH", DATA_DIR / "port_ocr.db"))

# Emphas Document Extraction API (from official user manual)
EMPHAS_BASE_URL = os.environ.get(
    "EMPHAS_BASE_URL", "https://dev.emphas.ai/document_extraction"
).rstrip("/")
EMPHAS_LAYOUT_ID = os.environ.get("EMPHAS_LAYOUT_ID", "letter_of_guarantee")
EMPHAS_TOKEN_TTL_SECONDS = 30 * 60
EMPHAS_TOKEN_REFRESH_MARGIN_SECONDS = 120
EMPHAS_TIMEOUT_SECONDS = int(os.environ.get("EMPHAS_TIMEOUT_SECONDS", "90"))

# Upload constraints
MAX_UPLOAD_BYTES = 25 * 1024 * 1024  # 25 MB
ALLOWED_EXTENSIONS = {".pdf", ".png", ".jpg", ".jpeg"}
ALLOWED_MIME_TYPES = {
    "application/pdf",
    "image/png",
    "image/jpeg",
    "image/jpg",
}
MIME_BY_EXTENSION = {
    ".pdf": "application/pdf",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
}

# Server & sessions
HOST = os.environ.get("PORT_OCR_HOST", "127.0.0.1")
PORT = int(os.environ.get("PORT_OCR_PORT", "8080"))
SESSION_COOKIE_NAME = "dw_port_session"
SESSION_TTL_SECONDS = 8 * 60 * 60  # 8 hours


def get_secret_key() -> bytes:
    """Return signing secret from env or persisted local key file."""
    env_key = os.environ.get("APP_SECRET_KEY")
    if env_key:
        return env_key.encode("utf-8")
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    key_file = DATA_DIR / ".secret_key"
    if key_file.exists():
        data = key_file.read_text(encoding="utf-8").strip()
        if len(data) >= 32:
            return data.encode("utf-8")
    generated = secrets.token_hex(32)
    key_file.write_text(generated, encoding="utf-8")
    return generated.encode("utf-8")
