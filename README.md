# DELISLE WALWYN – PORT OCR

Smart Document Processing & Crew Immigration Management POC for automating **Letter of Guarantee (LoG)** ingestion, Emphas OCR extraction, smart validation, manual review, approval workflows, and immutable audit logging.

## Quick Start (Node.js + Express Backend — Active)

```powershell
cd C:\Users\pravi\.gemini\antigravity\scratch\delisle-walwyn-port-ocr\backend-node
npm start
```

Open `http://127.0.0.1:8080` in your browser.

> **Backend Stack:** **Node.js v26+**, **Express 5**, **Multer 2**, **cookie-parser**, native `fetch` + `FormData` (Emphas OCR API), and built-in **`node:sqlite`** (`data/port_ocr.db`).  
> **Frontend Stack:** Modular HTML5 / CSS Design System / ES6 Modules (`frontend/`).  
> *(The earlier Python backend in `backend/` is preserved untouched as a reference fallback.)*

## Demo Login Accounts

| Role | Username / Email | Password |
|---|---|---|
| Simple User (Coordinator) | `User` | `User@1234` |
| Coordinator | `portservicessxm@delislewalwyn.com` | `PortServices2024!` |
| Reviewer | `marcia.foga@delislewalwyn.com` | `PortReview2024!` |
| Admin | `admin@delislewalwyn.com` | `PortAdmin2024!` |

All 12 pre-seeded records and 3 vessels are explicitly labelled `DEMO` (`is_demo = 1`) and contain **no fabricated OCR confidence percentages**.

## Emphas Document Extraction API Configuration

Environment overrides (optional):
- `EMPHAS_BASE_URL` (default: `https://dev.emphas.ai/document_extraction`)
- `EMPHAS_LAYOUT_ID` (default: `letter_of_guarantee`)
- `EMPHAS_TIMEOUT_SECONDS` (default: `90`)
- `PORT_OCR_HOST` (default: `127.0.0.1`)
- `PORT_OCR_PORT` (default: `8080`)
- `APP_SECRET_KEY` (optional; generated and stored in `data/.secret_key` if omitted)

Tokens are acquired via `POST /assign_token_session`, cached server-side for 30 minutes (auto-refreshed on expiry or HTTP 401), and never exposed to the browser or logs.

## Running Tests

```powershell
cd backend-node
npm test
```
## AI Code Review Testing

This section is added to test automated
Pull Request reviews using CodeRabbit.