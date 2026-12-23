// REST API client wrapper (supports both HttpOnly cookie and cross-origin Bearer session)
import { API_BASE } from '../config.js';

export class ApiError extends Error {
  constructor(message, status, data = null) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

export function getBearerToken() {
  try {
    return sessionStorage.getItem('dw_session_token') || '';
  } catch {
    return '';
  }
}

export function setBearerToken(token) {
  try {
    if (token) sessionStorage.setItem('dw_session_token', token);
    else sessionStorage.removeItem('dw_session_token');
  } catch {
    /* ignore */
  }
}

export function buildApiUrl(path) {
  if (/^https?:\/\//i.test(path)) return path;
  return `${API_BASE}${path}`;
}

async function request(method, path, body = null) {
  const opts = {
    method,
    credentials: API_BASE ? 'include' : 'same-origin',
    headers: {},
  };
  const bearer = getBearerToken();
  if (bearer) opts.headers.Authorization = `Bearer ${bearer}`;
  if (body !== null) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(buildApiUrl(path), opts);
  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : await res.text();
  if (!res.ok) {
    const msg = (data && data.error) || (data && data.message) || `Request failed (${res.status})`;
    throw new ApiError(msg, res.status, data);
  }
  if (path === '/api/auth/login' && data && data.token) {
    setBearerToken(data.token);
  }
  if (path === '/api/auth/logout') {
    setBearerToken('');
  }
  return data;
}

export const api = {
  get: (path) => request('GET', path),
  post: (path, body = {}) => request('POST', path, body),
  patch: (path, body = {}) => request('PATCH', path, body),

  uploadDocument(file, { allowDuplicate = false, autoExtract = true, onProgress = null } = {}) {
    return new Promise((resolve, reject) => {
      const form = new FormData();
      form.append('file', file);
      form.append('allow_duplicate', allowDuplicate ? 'true' : 'false');
      form.append('auto_extract', autoExtract ? 'true' : 'false');

      const xhr = new XMLHttpRequest();
      xhr.open('POST', buildApiUrl('/api/documents/upload'), true);
      xhr.withCredentials = true;
      const bearer = getBearerToken();
      if (bearer) xhr.setRequestHeader('Authorization', `Bearer ${bearer}`);

      if (onProgress && xhr.upload) {
        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
        };
      }
      xhr.onload = () => {
        let parsed = null;
        try {
          parsed = JSON.parse(xhr.responseText);
        } catch {
          parsed = { error: 'Unexpected server response.' };
        }
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(parsed);
        } else {
          reject(new ApiError(parsed.error || parsed.message || `Upload failed (${xhr.status})`, xhr.status, parsed));
        }
      };
      xhr.onerror = () => reject(new ApiError('Network error while uploading file.', 0));
      xhr.send(form);
    });
  },
};
