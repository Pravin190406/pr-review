# Delisle Walwyn – Port Immigration & Crew OCR Deployment Runbook

## 1. Architecture Overview

```mermaid
flowchart LR
  User["Port Coordinator Browser"] --> Vercel["Vercel (Static Frontend: frontend/)"]
  Vercel -->|HTTPS REST API + CORS| Render["Render Free Web Service (Node.js + Express: backend-node/)"]
  Render --> Turso["Turso (Hosted SQLite / libSQL: delisle-port-prod)"]
  Render --> R2["Cloudflare R2 (Private Bucket: delisle-port-documents)"]
  Render --> Emphas["Emphas Document Extraction API"]
  GitHub["GitHub Private Repo (delisle-port-immigration)"] -->|Push to main| Vercel
  GitHub -->|Push to main| Render
```

## 2. Actual Project Stack (Audited)
- **Frontend:** Modular HTML5 + CSS3 Design System + Native ES6 Modules (`frontend/` — no React/Vite build step required; served directly by Vercel via `vercel.json`).
- **Backend:** **Node.js v26+**, **Express 5**, **Multer 2**, **CORS**, **cookie-parser** (`backend-node/`).
- **Database:** Local **SQLite 3** (`node:sqlite`, `data/port_ocr.db`) with **`@libsql/client`** migration tooling for **Turso** (`delisle-port-prod`).
- **Document Storage:** Local `storage/documents/` fallback + **`storageService.js`** adapter for **Cloudflare R2** (`delisle-port-documents`).
- **External OCR:** Emphas Document Extraction API (`https://dev.emphas.ai/document_extraction`, `layout_id=letter_of_guarantee`).

## 3. Existing Backup (Outside Repository)
Location: `C:\Users\pravi\.gemini\antigravity\scratch\deployment-backups\`
- `sqlite-original-backup.db` — WAL-consistent online SQLite backup (`integrity_check: ok`, `foreign_key_check: 0`)
- `sqlite-schema.sql` — complete DDL export
- `sqlite-data.sql` — complete `INSERT` data export
- `storage-documents-backup/` — copy of all 4 real uploaded documents
- `migration-report.md` — exact pre-migration table row counts

> Never commit `data/`, `*.db`, `*.db-wal`, `storage/documents/*`, `.env`, or `deployment-backups/`.

## 4. Service Setup & Automatic CI/CD Checklist

### A. GitHub (Private Repository: `delisle-port-immigration`)
1. Authenticate via `gh auth login` or the Antigravity GitHub plugin.
2. Create private repo `delisle-port-immigration` with branches `main` (production) and `develop` (staging/preview).
3. Push repository (verify `git status` shows zero `.db`, `.env`, `.secret_key`, or uploaded document files).

### B. Turso (`delisle-port-prod`)
```powershell
turso auth login
turso db create delisle-port-prod
turso db show delisle-port-prod --url
turso db tokens create delisle-port-prod
```
Run the controlled non-destructive migration script:
```powershell
cd backend-node
$env:TURSO_DATABASE_URL = "<your-turso-url>"
$env:TURSO_AUTH_TOKEN = "<your-turso-token>"
node scripts/migrate-to-turso.js
```
Confirm all 9 table counts match and `Foreign key issues in Turso: 0`.

### C. Cloudflare R2 (`delisle-port-documents`)
1. Create a **private** R2 bucket named `delisle-port-documents`.
2. Generate an R2 API token with Object Read & Write access scoped to `delisle-port-documents`.
3. Upload existing documents non-destructively:
```powershell
cd backend-node
$env:R2_ACCOUNT_ID = "<account-id>"
$env:R2_ACCESS_KEY_ID = "<access-key-id>"
$env:R2_SECRET_ACCESS_KEY = "<secret-access-key>"
$env:R2_BUCKET_NAME = "delisle-port-documents"
node scripts/migrate-documents-to-r2.js
```

### D. Render (`delisle-port-immigration-api`)
1. Connect private GitHub repo `delisle-port-immigration` (Blueprint file: `render.yaml`).
2. Root directory: `backend-node` · Build: `npm install --omit=dev` · Start: `npm start` · Health check: `/api/health`.
3. Add secret environment variables in Render Dashboard (`FRONTEND_URL`, `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, `APP_SECRET_KEY`, `EMPHAS_API_BASE_URL`, `EMPHAS_LAYOUT_ID`, `EMPHAS_TIMEOUT_SECONDS`).
4. Verify `GET https://<render-url>/api/health` returns `{"status":"ok","database":"ok",...}`.

### E. Vercel (Frontend)
1. Connect private GitHub repo `delisle-port-immigration` (uses `vercel.json`).
2. Output directory: `frontend` (no build command needed).
3. Configure `window.__PORT_OCR_API_BASE__ = "https://<render-url>"` for production API routing (or inject via a tiny build script).
4. Set `FRONTEND_URL` on Render to the exact Vercel production URL (no trailing slash).

## 5. Rollback Procedures
- **Vercel:** Deployments tab → select previous successful production deployment → **Promote to Production** (instant rollback).
- **Render:** Events/Deploys tab → select last healthy deploy → **Rollback to this deploy** (failed builds never overwrite the active service).
- **Database:** Restore from `deployment-backups/sqlite-original-backup.db` (or Turso point-in-time recovery on supported plans).

## 6. Free-Tier Limitations to Know
- **Render Free Web Service:** Sleeps after ~15 minutes of inactivity (first request after sleep takes ~30–60s cold start); local filesystem is ephemeral (hence R2 + Turso are required for persistence).
- **Turso Free Plan:** Generous storage/row-read quota suitable for POC volume; monitor monthly reads/writes.
- **Cloudflare R2 Free Tier:** 10 GB storage, 1M Class A ops/mo, 10M Class B ops/mo, zero egress fees.
- **Vercel Hobby Plan:** Free for personal/POC non-commercial use with automatic Git previews and production deploys on `main`.
- **Emphas API (`dev.emphas.ai`):** Dev sandbox extraction latency varies (observed `23s`–`30s`, occasionally >`90s` timeout).

## PR Agent checks
