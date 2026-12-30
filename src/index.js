// Official Node.js client for the Mailvetted email verification API. No dependencies (Node 18+ fetch).
import { createHmac, timingSafeEqual } from "node:crypto";

export const VERSION = "0.1.0";
export const BATCH_MAX = 500;
const FINAL_BATCH = ["completed", "cancelled", "failed"];
const FINAL_FIND = ["completed", "cancelled", "failed", "paused_no_credits"];

export class MailvettedError extends Error {
  constructor(message, { status = 0, code = "", body = {} } = {}) {
    super(message);
    this.name = "MailvettedError";
    this.status = status;
    this.code = code;
    this.body = body;
  }
}
export class AuthenticationError extends MailvettedError { constructor(m, o) { super(m, o); this.name = "AuthenticationError"; } }
export class InsufficientCreditsError extends MailvettedError { constructor(m, o) { super(m, o); this.name = "InsufficientCreditsError"; } }
export class PermissionDeniedError extends MailvettedError { constructor(m, o) { super(m, o); this.name = "PermissionDeniedError"; } }
export class NotFoundError extends MailvettedError { constructor(m, o) { super(m, o); this.name = "NotFoundError"; } }
export class InvalidRequestError extends MailvettedError { constructor(m, o) { super(m, o); this.name = "InvalidRequestError"; } }
export class RateLimitError extends MailvettedError {
  constructor(m, o = {}) { super(m, o); this.name = "RateLimitError"; this.retryAfter = o.retryAfter ?? 0; }
}
export class APIConnectionError extends MailvettedError { constructor(m, o) { super(m, o); this.name = "APIConnectionError"; } }

const BY_STATUS = { 401: AuthenticationError, 402: InsufficientCreditsError, 403: PermissionDeniedError,
  404: NotFoundError, 422: InvalidRequestError, 429: RateLimitError };

const env = (k) => (typeof process !== "undefined" && process.env ? process.env[k] : undefined);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Mailvetted {
  /**
   * @param {string} [apiKey] ev_live_... or ev_test_...; defaults to MAILVETTED_API_KEY
   * @param {{baseUrl?: string, timeout?: number, maxRetries?: number, fetch?: typeof fetch}} [options]
   */
  constructor(apiKey, options = {}) {
    this.apiKey = apiKey || env("MAILVETTED_API_KEY") || "";
    if (!this.apiKey) throw new MailvettedError("No API key. Pass it to new Mailvetted() or set MAILVETTED_API_KEY.");
    this.baseUrl = (options.baseUrl || env("MAILVETTED_BASE_URL") || "https://mailvetted.com").replace(/\/+$/, "");
    this.timeout = options.timeout ?? 40_000;
    this.maxRetries = Math.max(0, options.maxRetries ?? 2);
    this._fetch = options.fetch || globalThis.fetch;
    if (!this._fetch) throw new MailvettedError("fetch is not available; use Node 18+ or pass options.fetch.");
    /** Rate-limit headers of the last response. */
    this.rateLimit = {};
  }

  /** Verify one address. */
  verify(email, { activity = false } = {}) {
    return this._request("GET", "/api/v1/verify", { params: { email, ...(activity ? { activity: "true" } : {}) } });
  }

  /** Start a bulk verification of up to 500 addresses. */
  createBatch(emails, { callbackUrl, activity = false } = {}) {
    const list = [...emails];
    if (list.length > BATCH_MAX) throw new RangeError(`A batch takes at most ${BATCH_MAX} addresses; use verifyMany() for more.`);
    const body = { emails: list };
    if (callbackUrl) body.callback_url = callbackUrl;
    if (activity) body.activity = true;
    return this._request("POST", "/api/v1/batch", { body });
  }

  getBatch(id) { return this._request("GET", `/api/v1/batch/${Number(id)}`); }

  async listBatches({ status, limit } = {}) {
    const params = {};
    if (status) params.status = status;
    if (limit) params.limit = String(limit);
    return (await this._request("GET", "/api/v1/batches", { params })).batches ?? [];
  }

  /** Poll until the batch is finished (by default also until catch-all addresses got their second check). */
  async waitForBatch(id, { timeout = 3_600_000, interval = 5_000, waitForCatchAll = true } = {}) {
    const deadline = Date.now() + timeout;
    let delay = Math.max(1000, interval);
    for (;;) {
      const b = await this.getBatch(id);
      if (FINAL_BATCH.includes(b.status) && (!waitForCatchAll || b.catch_all_final !== false || b.status !== "completed")) return b;
      if (Date.now() + delay > deadline) throw new MailvettedError(`Batch ${id} didn't finish in time.`, { code: "timeout", body: b });
      await sleep(delay);
      delay = Math.min(delay * 1.5, 30_000);
    }
  }

  /** Verify any number of addresses in batches of 500; returns one result per input, in order. */
  async verifyMany(emails, { timeout = 6 * 3_600_000, interval = 5_000, activity = false } = {}) {
    const given = [...emails].map((e) => String(e ?? "").trim()).filter(Boolean);
    const seen = new Set();
    const unique = given.filter((e) => { const k = e.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
    const byEmail = new Map();
    const deadline = Date.now() + timeout;
    for (let i = 0; i < unique.length; i += BATCH_MAX) {
      const batch = await this.createBatch(unique.slice(i, i + BATCH_MAX), { activity });
      const done = await this.waitForBatch(batch.id, { timeout: Math.max(1000, deadline - Date.now()), interval });
      for (const r of done.emails ?? []) byEmail.set(String(r.email).toLowerCase(), r);
    }
    return given.map((e) => byEmail.get(e.toLowerCase()) ?? { email: e, state: "unknown", reason: "not_returned" });
  }

  account() { return this._request("GET", "/api/v1/account"); }

  /** Find a work email: { fullName | firstName+lastName, domain | company }. */
  find({ fullName, firstName, lastName, domain, company } = {}) {
    const params = Object.fromEntries(Object.entries({ full_name: fullName, first_name: firstName,
      last_name: lastName, domain, company }).filter(([, v]) => v));
    return this._request("GET", "/api/v1/find", { params });
  }

  createFindBatch(people) { return this._request("POST", "/api/v1/find/batch", { body: { people: [...people] } }); }
  getFindBatch(id) { return this._request("GET", `/api/v1/find/batch/${Number(id)}`); }

  async waitForFindBatch(id, { timeout = 3_600_000, interval = 5_000 } = {}) {
    const deadline = Date.now() + timeout;
    let delay = Math.max(1000, interval);
    for (;;) {
      const b = await this.getFindBatch(id);
      if (FINAL_FIND.includes(b.status)) return b;
      if (Date.now() + delay > deadline) throw new MailvettedError(`Find batch ${id} didn't finish in time.`, { code: "timeout", body: b });
      await sleep(delay);
      delay = Math.min(delay * 1.5, 30_000);
    }
  }

  async _request(method, path, { params, body } = {}) {
    const url = new URL(this.baseUrl + path);
    for (const [k, v] of Object.entries(params ?? {})) url.searchParams.set(k, v);
    const headers = { Authorization: `Bearer ${this.apiKey}`, Accept: "application/json",
      "User-Agent": `mailvetted-node/${VERSION}`, "X-Client": `mailvetted-node/${VERSION}` };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    for (let attempt = 0; ; attempt++) {
      let res;
      try {
        res = await this._fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(this.timeout) });
      } catch (e) {
        // A POST may have reached the server; repeating it would start a second batch.
        if (method === "GET" && attempt < this.maxRetries) { await sleep(backoff(attempt + 1, 0)); continue; }
        throw new APIConnectionError(`Could not reach ${this.baseUrl}: ${e?.message ?? e}`);
      }
      this._remember(res.headers);
      const text = await res.text();
      let data = {};
      try { data = text ? JSON.parse(text) : {}; } catch { if (res.ok) throw new MailvettedError("The API returned something that isn't JSON.", { code: "bad_response" }); }
      if (res.ok) return data;
      const err = toError(res.status, data, res.headers);
      const retryable = err instanceof RateLimitError || (res.status >= 500 && method === "GET");
      if (retryable && attempt < this.maxRetries) { await sleep(backoff(attempt + 1, err.retryAfter)); continue; }
      throw err;
    }
  }

  _remember(h) {
    const out = {};
    for (const k of ["limit", "remaining", "reset"]) {
      const v = h?.get?.(`x-ratelimit-${k}`);
      if (v != null && /^\d+$/.test(v)) out[k] = Number(v);
    }
    if (Object.keys(out).length) this.rateLimit = out;
  }
}

function toError(status, data, headers) {
  const e = (data && typeof data.error === "object" && data.error) || {};
  const Cls = BY_STATUS[status] ?? MailvettedError;
  const opts = { status, code: e.code ?? "", body: data };
  if (Cls === RateLimitError) opts.retryAfter = Number(headers?.get?.("retry-after")) || 0;
  return new Cls(e.message || `HTTP ${status}`, opts);
}

function backoff(attempt, retryAfter) {
  if (retryAfter) return Math.min(retryAfter, 60) * 1000;
  return Math.min(500 * 2 ** attempt, 8000) + Math.random() * 250;
}

/**
 * Check the X-Signature header of a batch webhook. Pass the raw body (string or Buffer), before JSON parsing.
 * @returns {boolean}
 */
export function verifyWebhook(secret, body, signatureHeader, { tolerance = 300, now = Date.now() / 1000 } = {}) {
  if (!secret || !signatureHeader) return false;
  const parts = Object.fromEntries(String(signatureHeader).split(",").map((p) => {
    const i = p.indexOf("="); return [p.slice(0, i).trim(), p.slice(i + 1).trim()];
  }));
  const ts = Number(parts.t);
  if (!Number.isInteger(ts) || Math.abs(now - ts) > tolerance || !parts.v1) return false;
  const raw = typeof body === "string" ? Buffer.from(body) : Buffer.from(body);
  const expected = createHmac("sha256", secret).update(`${ts}.`).update(raw).digest("hex");
  const a = Buffer.from(expected), b = Buffer.from(parts.v1);
  return a.length === b.length && timingSafeEqual(a, b);
}

export default Mailvetted;
