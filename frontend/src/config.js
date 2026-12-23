// Deployment-safe API base resolver.
// - Defaults to '' (same-origin): works automatically on ANY cloudflared URL,
//   on local Express (127.0.0.1:8080), and on Vite dev server via /api proxy (127.0.0.1:5173).
// - For split hosting (e.g. Vercel -> Render), set VITE_API_BASE_URL in environment variables.
const envBase = import.meta.env.VITE_API_BASE_URL;
const winBase = typeof window !== 'undefined' ? window.__PORT_OCR_API_BASE__ : undefined;

export const API_BASE = String(
  envBase !== undefined ? envBase : winBase !== undefined ? winBase : ''
).replace(/\/+$/, '');
