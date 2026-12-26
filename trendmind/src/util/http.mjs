// HTTP client nhỏ: retry (429/5xx/lỗi mạng) với backoff mũ + jitter, Retry-After, timeout, robots.txt, giới hạn kích thước.
// fetchImpl/sleep/now/random có thể tiêm vào để test xác định, không cần mạng.
import { log } from './log.mjs';
import { redactUrl, redactText } from './url.mjs';
import { isPrivateHost } from './net.mjs';

export class HttpError extends Error {
  constructor(status, url, message, cause, headers) {
    super(redactText(message ?? `HTTP ${status} cho ${redactUrl(url)}`)); // không để query/userinfo lọt vào lỗi
    this.name = 'HttpError'; this.status = status; this.url = redactUrl(url);
    if (cause) this.cause = cause;
    this.headers = headers ?? {}; // chỉ các header an toàn (xem pickHeaders)
  }
}
// Chỉ giữ retry-after và x-ratelimit-{limit,remaining,reset}; khoá chữ thường, giá trị cắt 100 ký tự.
const KEEP = new Set(['retry-after', 'x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset']);
function pickHeaders(h) {
  const out = {};
  try { for (const [k, v] of h.entries()) { const lk = k.toLowerCase(); if (KEEP.has(lk)) out[lk] = String(v).slice(0, 100); } } catch { /* bỏ qua */ }
  return out;
}
export class RobotsDisallowed extends Error {
  constructor(url) { super(`robots.txt không cho phép: ${redactUrl(url)}`); this.name = 'RobotsDisallowed'; this.url = redactUrl(url); }
}

const DEFAULT_UA = 'trendmind/0.1 (+local research tool)';
const UA_TOKEN = 'trendmind';
const BASE_MS = 500; const CAP_MS = 30_000; const RETRY_AFTER_CAP_MS = 60_000;
const MAX_REDIRECTS = 5;

function assertHttp(url) {
  let u;
  try { u = new URL(url); } catch { throw new HttpError(0, String(url), 'URL không hợp lệ'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new HttpError(0, String(url), `scheme không được hỗ trợ: ${u.protocol}`);
  return u;
}

function parseRetryAfter(v, nowMs) {
  if (v === null || v === undefined || v === '') return null;
  const s = String(v).trim();
  let ms;
  if (/^\d+(\.\d+)?$/.test(s)) ms = Number(s) * 1000;
  else { const t = Date.parse(s); if (Number.isNaN(t)) return null; ms = t - nowMs; }
  return Math.min(Math.max(ms, 0), RETRY_AFTER_CAP_MS);
}

// --- robots.txt ---
function parseRobots(text) {
  const groups = []; let cur = null; let lastWasAgent = false;
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^\s*([A-Za-z-]+)\s*:\s*(.*?)\s*(?:#.*)?$/.exec(line);
    if (!m) { if (!line.trim()) lastWasAgent = false; continue; }
    const key = m[1].toLowerCase(); const val = m[2];
    if (key === 'user-agent') {
      if (!cur || !lastWasAgent) { cur = { agents: [], rules: [] }; groups.push(cur); }
      cur.agents.push(val.toLowerCase()); lastWasAgent = true;
    } else if ((key === 'allow' || key === 'disallow') && cur) {
      lastWasAgent = false;
      if (val !== '') cur.rules.push({ allow: key === 'allow', pattern: val }); // "Disallow:" rỗng = cho phép hết
    } else lastWasAgent = false;
  }
  return groups;
}

function patternToRegex(p) {
  const anchored = p.endsWith('$'); const body = anchored ? p.slice(0, -1) : p;
  const re = body.split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
  return new RegExp(`^${re}${anchored ? '$' : ''}`);
}

function robotsAllows(groups, pathAndQuery) {
  const specific = groups.filter((g) => g.agents.includes(UA_TOKEN));
  const chosen = specific.length ? specific : groups.filter((g) => g.agents.includes('*'));
  let best = null;
  for (const g of chosen) for (const r of g.rules) {
    if (!patternToRegex(r.pattern).test(pathAndQuery)) continue;
    const len = r.pattern.replace(/\$$/, '').length;
    if (!best || len > best.len || (len === best.len && r.allow && !best.allow)) best = { len, allow: r.allow };
  }
  return best ? best.allow : true;
}

export function createHttp({
  fetchImpl = globalThis.fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = () => Date.now(),
  random = Math.random, allowPrivate = false, userAgent = DEFAULT_UA, maxRetries = 3, timeoutMs = 15_000, maxBytes = 5 * 1024 * 1024,
} = {}) {
  const robotsCache = new Map(); // origin -> Promise<groups|null>  (null = không có luật => cho phép)

  async function readCapped(res, url) {
    const declared = Number(res.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > maxBytes) throw new HttpError(res.status, url, `phản hồi quá lớn (>${maxBytes} byte)`);
    if (!res.body?.getReader) {
      const t = await res.text();
      if (Buffer.byteLength(t) > maxBytes) throw new HttpError(res.status, url, `phản hồi quá lớn (>${maxBytes} byte)`);
      return t;
    }
    const reader = res.body.getReader(); const chunks = []; let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) { await reader.cancel().catch(() => {}); throw new HttpError(res.status, url, `phản hồi quá lớn (>${maxBytes} byte)`); }
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString('utf8');
  }

  // Một lần gọi (không retry), tự theo redirect http(s) thủ công để kiểm scheme.
  async function once(url, headers) {
    let cur = url; const origin0 = new URL(url).origin;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const cu = assertHttp(cur);
      if (!allowPrivate && isPrivateHost(cu.hostname)) throw new HttpError(0, cur, 'địa chỉ nội bộ không được phép'); // mọi hop, gồm URL đầu và redirect
      if (new URL(cur).origin !== origin0) { // khác origin: không gửi thông tin xác thực
        headers = Object.fromEntries(Object.entries(headers).filter(([k]) => !/^(authorization|cookie|proxy-authorization)$/i.test(k)));
      }
      const res = await fetchImpl(cur, { method: 'GET', headers, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
      if (res.status >= 300 && res.status < 400 && res.status !== 304) {
        const loc = res.headers.get('location');
        if (!loc) throw new HttpError(res.status, url, `redirect ${res.status} thiếu Location`);
        try { cur = new URL(loc, cur).toString(); } catch { throw new HttpError(res.status, url, 'redirect có Location không hợp lệ'); }
        continue;
      }
      return { res, finalUrl: cur };
    }
    throw new HttpError(0, url, `quá ${MAX_REDIRECTS} lần redirect`);
  }

  async function request(url, headers, retries) {
    for (let attempt = 0; ; attempt++) {
      let res; let netErr = null;
      try { ({ res } = await once(url, headers)); } catch (e) {
        if (e instanceof HttpError) throw e; // scheme/redirect: không retry
        netErr = e;
      }
      if (res && res.status !== 429 && res.status < 500) {
        if (res.status === 304) return { status: 304, text: '', headers: {}, notModified: true };
        if (res.status >= 400) { await res.body?.cancel?.().catch(() => {}); throw new HttpError(res.status, url, undefined, undefined, pickHeaders(res.headers)); }
        const text = await readCapped(res, url);
        return { status: res.status, text, headers: Object.fromEntries(res.headers.entries()), notModified: false };
      }
      // lỗi retry-được: 429, 5xx, lỗi mạng
      if (attempt >= retries) {
        if (res) { const ph = pickHeaders(res.headers); await res.body?.cancel?.().catch(() => {}); throw new HttpError(res.status, url, undefined, undefined, ph); }
        throw new HttpError(0, url, `lỗi mạng: ${netErr?.message ?? netErr}`, netErr);
      }
      const ra = res ? parseRetryAfter(res.headers.get('retry-after'), now()) : null;
      if (res) await res.body?.cancel?.().catch(() => {});
      const backoff = Math.min(CAP_MS, BASE_MS * 2 ** attempt) * (0.5 + random() * 0.5);
      await sleep(ra ?? backoff);
    }
  }

  // Trả { groups, warning? }. 401/403 => cấm hết (không đoán là được phép). 404/410 và 4xx khác => không có luật => cho phép.
  // 5xx/lỗi mạng: tạm cho phép lần này nhưng KHÔNG cache (lần sau thử lại) và trả warning để lộ ra ở run.
  async function robotsFor(u) {
    if (!robotsCache.has(u.origin)) {
      const p = (async () => {
        const robotsUrl = `${u.origin}/robots.txt`;
        try {
          const r = await request(robotsUrl, { 'User-Agent': userAgent, Accept: 'text/plain' }, 0);
          return { groups: parseRobots(r.text) };
        } catch (e) {
          if (e instanceof HttpError && (e.status === 401 || e.status === 403)) return { disallowAll: true };
          if (e instanceof HttpError && e.status >= 400 && e.status < 500) return { groups: null };
          const warning = `robots.txt của ${u.host} không đọc được (${e?.status ? `HTTP ${e.status}` : 'lỗi mạng'}), tạm cho phép lần này`;
          log('warn', 'robots.txt không đọc được, tạm cho phép', { host: u.host, status: e?.status ?? 0 });
          return { groups: null, warning, transient: true };
        }
      })();
      robotsCache.set(u.origin, p);
      p.then((v) => { if (v.transient) robotsCache.delete(u.origin); });
    }
    return robotsCache.get(u.origin);
  }

  return {
    async get(url, { headers = {}, respectRobots = false, etag, retries } = {}) {
      if (retries !== undefined && (!Number.isInteger(retries) || retries < 0)) throw new TypeError('retries phải là số nguyên >= 0');
      const u = assertHttp(url);
      let robotsWarning;
      if (respectRobots) {
        const rb = await robotsFor(u);
        if (rb.disallowAll || (rb.groups && !robotsAllows(rb.groups, u.pathname + u.search))) throw new RobotsDisallowed(String(url));
        robotsWarning = rb.warning;
      }
      const h = { 'User-Agent': userAgent, ...headers };
      if (etag) h['If-None-Match'] = etag;
      const out = await request(String(url), h, retries ?? maxRetries);
      return robotsWarning ? { ...out, warnings: [robotsWarning] } : out;
    },
  };
}
