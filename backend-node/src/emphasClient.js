'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {
  EMPHAS_BASE_URL,
  EMPHAS_LAYOUT_ID,
  EMPHAS_TIMEOUT_MS,
  EMPHAS_TOKEN_REFRESH_MARGIN_SECONDS,
  EMPHAS_TOKEN_TTL_SECONDS,
  MIME_BY_EXTENSION,
} = require('./config');

/**
 * Structured error raised when Emphas Document Extraction API calls fail.
 */
class EmphasAPIError extends Error {
  constructor(code, message, statusCode = null, retryable = false) {
    super(message);
    this.name = 'EmphasAPIError';
    this.code = code;
    this.statusCode = statusCode;
    this.retryable = retryable;
  }
}

function extractTokenFromResponse(payload) {
  if (typeof payload === 'string' && payload.trim()) return payload.trim();
  if (!payload || typeof payload !== 'object') return null;
  for (const key of ['access_token', 'token', 'session_token', 'auth_token']) {
    if (typeof payload[key] === 'string' && payload[key].trim()) {
      return payload[key].trim();
    }
  }
  if (payload.data && typeof payload.data === 'object') {
    for (const key of ['access_token', 'token', 'session_token', 'auth_token']) {
      if (typeof payload.data[key] === 'string' && payload.data[key].trim()) {
        return payload.data[key].trim();
      }
    }
  }
  return null;
}

/**
 * Backend-only Emphas Document Extraction API client:
 *   1. POST {baseUrl}/assign_token_session  (no auth header, no body; 30-min token)
 *   2. POST {baseUrl}/file_upload           (Authorization: Bearer <token>,
 *                                            multipart FormData: file, file_name, layout_id)
 *
 * Access tokens stay strictly in server memory and are never returned to clients or logged.
 */
class EmphasClient {
  constructor({
    baseUrl = EMPHAS_BASE_URL,
    layoutId = EMPHAS_LAYOUT_ID,
    timeoutMs = EMPHAS_TIMEOUT_MS,
    fetchFn = globalThis.fetch,
  } = {}) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.layoutId = layoutId;
    this.timeoutMs = timeoutMs;
    this.fetchFn = fetchFn;
    this._cachedToken = null;
    this._tokenExpiresAt = 0;
    this._lastError = null;
  }

  getStatus() {
    const now = Date.now() / 1000;
    const hasValid = Boolean(this._cachedToken && now < this._tokenExpiresAt);
    const remaining = hasValid ? Math.max(0, Math.floor(this._tokenExpiresAt - now)) : 0;
    return {
      base_url: this.baseUrl,
      layout_id: this.layoutId,
      token_cached: hasValid,
      token_ttl_remaining_seconds: remaining,
      token_validity_minutes: Math.floor(EMPHAS_TOKEN_TTL_SECONDS / 60),
      last_error: this._lastError,
    };
  }

  invalidateToken() {
    this._cachedToken = null;
    this._tokenExpiresAt = 0;
  }

  async getToken(forceRefresh = false) {
    const now = Date.now() / 1000;
    if (
      !forceRefresh &&
      this._cachedToken &&
      now < this._tokenExpiresAt - EMPHAS_TOKEN_REFRESH_MARGIN_SECONDS
    ) {
      return this._cachedToken;
    }

    const url = `${this.baseUrl}/assign_token_session`;
    let resp;
    try {
      resp = await this.fetchFn(url, {
        method: 'POST',
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      const msg = `Unable to reach Emphas OCR service at ${this.baseUrl}: ${err.message || err}`;
      this._lastError = msg;
      throw new EmphasAPIError('API_UNAVAILABLE', msg, null, true);
    }

    if (!resp.ok) {
      const msg = `Emphas token authentication failed (HTTP ${resp.status}).`;
      this._lastError = msg;
      throw new EmphasAPIError('AUTH_FAILED', msg, resp.status, resp.status >= 500);
    }

    const rawText = await resp.text();
    let payload;
    try {
      payload = JSON.parse(rawText);
    } catch {
      payload = rawText.trim();
    }

    const token = extractTokenFromResponse(payload);
    if (!token) {
      const msg = 'Emphas token endpoint returned an unexpected response without an access token.';
      this._lastError = msg;
      throw new EmphasAPIError('INVALID_TOKEN_RESPONSE', msg, null, false);
    }

    this._cachedToken = token;
    this._tokenExpiresAt = Date.now() / 1000 + EMPHAS_TOKEN_TTL_SECONDS;
    this._lastError = null;
    return token;
  }

  async extractDocument(filePath, originalFilename, mimeType = null, onStage = null) {
    if (!fs.existsSync(filePath)) {
      throw new EmphasAPIError('FILE_NOT_FOUND', 'Original document file could not be found on server.', null, false);
    }

    const fileBuffer = fs.readFileSync(filePath);
    const ext = path.extname(originalFilename).toLowerCase();
    const resolvedMime = mimeType || MIME_BY_EXTENSION[ext] || 'application/octet-stream';
    const started = performance.now();

    let attempts = 0;
    let lastAuthError = null;

    while (attempts < 2) {
      attempts += 1;
      if (onStage) onStage('AUTHENTICATING');
      const token = await this.getToken(attempts > 1);

      if (onStage) onStage('EXTRACTING');

      // Native FormData sets multipart/form-data boundary automatically (DO NOT set Content-Type manually)
      const form = new FormData();
      form.append('layout_id', this.layoutId);
      form.append('file_name', originalFilename);
      form.append('file', new Blob([fileBuffer], { type: resolvedMime }), originalFilename);

      const url = `${this.baseUrl}/file_upload`;
      let resp;
      try {
        resp = await this.fetchFn(url, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/json',
          },
          body: form,
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (err) {
        const msg = `Emphas OCR service is unavailable or timed out: ${err.message || err}`;
        this._lastError = msg;
        throw new EmphasAPIError('API_UNAVAILABLE', msg, null, true);
      }

      if (!resp.ok) {
        if (resp.status === 401 && attempts === 1) {
          this.invalidateToken();
          lastAuthError = new EmphasAPIError(
            'TOKEN_EXPIRED',
            'Emphas access token was rejected or expired; retry exhausted.',
            401,
            true
          );
          continue;
        }
        let msg = `Emphas OCR extraction failed (HTTP ${resp.status}).`;
        if (resp.status === 401) {
          msg = 'Emphas API rejected the session token (HTTP 401 Unauthorized).';
        } else if (resp.status === 400) {
          msg = `Emphas API rejected the upload request (HTTP 400). Verify layout_id='${this.layoutId}' and file format.`;
        }
        this._lastError = msg;
        throw new EmphasAPIError('EXTRACTION_FAILED', msg, resp.status, resp.status >= 500);
      }

      const rawText = await resp.text();
      const elapsedMs = Math.round(performance.now() - started);

      if (!rawText.trim()) {
        throw new EmphasAPIError('EMPTY_RESPONSE', 'Emphas OCR API returned an empty response.', null, true);
      }

      let parsed;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        throw new EmphasAPIError('INVALID_RESPONSE', 'Emphas OCR API returned invalid JSON.', null, true);
      }

      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new EmphasAPIError('INVALID_RESPONSE', 'Emphas OCR API response must be a JSON object.', null, false);
      }

      const apiStatus = String(parsed.status || '').toLowerCase();
      const data = parsed.data;
      if (apiStatus !== 'success' || !data || typeof data !== 'object') {
        const detail = parsed.message || parsed.error || `Unexpected status '${parsed.status}'.`;
        throw new EmphasAPIError('EXTRACTION_FAILED', `Emphas OCR extraction did not succeed: ${detail}`, null, false);
      }

      const header = data.HeaderDetails && typeof data.HeaderDetails === 'object' ? data.HeaderDetails : {};
      const lineItems = Array.isArray(data.LineItemDetails) ? data.LineItemDetails : [];
      const handwritten = data.Handwritten && typeof data.Handwritten === 'object' && !Array.isArray(data.Handwritten)
        ? data.Handwritten
        : {};
      // Only capture confidence when Emphas actually supplies it
      const confidence = typeof data.confidence === 'number' || (data.confidence && typeof data.confidence === 'object')
        ? data.confidence
        : null;

      this._lastError = null;
      return {
        api_status: 'success',
        raw_response: parsed,
        header_details: header,
        line_items: lineItems,
        handwritten,
        confidence,
        processing_time_ms: elapsedMs,
      };
    }

    throw lastAuthError || new EmphasAPIError('TOKEN_EXPIRED', 'Emphas authentication failed after token refresh.');
  }
}

function mapHeaderToRecordFields(header = {}) {
  const s = (key) => (header[key] !== null && header[key] !== undefined ? String(header[key]).trim() : '');
  return {
    letter_title: s('letter_title') || 'Letter of Guarantee',
    full_name: s('name'),
    position: s('position'),
    nationality: s('nationality'),
    date_of_birth: s('date_of_birth'),
    passport_number: s('passport_number'),
    passport_expiration_date: s('passport_expiration_date'),
    cruise_line: s('cruise_line'),
    vessel_name: s('vessel_name'),
    arrival_date: s('arrival_date'),
    embarkation_date: s('embarkation_date'),
    hotel_name: s('hotel_details'),
    reason_for_stay: s('reason_for_stay'),
    transportation_provider: s('transportation'),
    issuer_address: s('issuer_address'),
    issuer_phone: s('issuer_phone'),
    issuer_email: s('issuer_email'),
  };
}

function mapLineItemsToFlights(lineItems = []) {
  return lineItems
    .filter((item) => item && typeof item === 'object')
    .map((item) => ({
      flight_number: String(item['Flight#'] ?? item.flight_number ?? '').trim(),
      travel_date: String(item.Date ?? item.date ?? '').trim(),
      origin: String(item.From ?? item.from ?? '').trim(),
      destination: String(item.To ?? item.to ?? '').trim(),
      depart_time: String(item.Depart ?? item.depart ?? '').trim(),
      arrive_time: String(item.Arrive ?? item.arrive ?? '').trim(),
    }));
}

const emphasClient = new EmphasClient();

module.exports = {
  EmphasAPIError,
  EmphasClient,
  emphasClient,
  mapHeaderToRecordFields,
  mapLineItemsToFlights,
};
