// Server dashboard: node:http, bind 127.0.0.1, allow-list Host, static + API JSON.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { registerRoutes, createRouter, createSourceRoutes, createResearchRoutes, createScoringRoutes, createContentRoutes, createExportRoutes, createPerformanceRoutes, createAutomationRoutes, HttpError } from './api.mjs';
import { createHttp } from '../util/http.mjs';
import { log } from '../util/log.mjs';
import { redact } from '../llm/provider.mjs';
import { createOfflineProvider } from '../llm/offline.mjs';

const PUBLIC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'public');
const MAX_BODY = 1024 * 1024;
const ALLOWED_METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH']);
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
};
const SEC_HEADERS = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; frame-ancestors 'none'",
};

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
// Chống CSRF/DNS-rebinding cho mọi route ghi (gồm extraRoutes sau này). Không có Origin (curl, CLI, test node) vẫn được.
function csrfCheck(req, port) {
  const ct = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
  if (ct !== 'application/json') throw new HttpError(415, 'Content-Type phải là application/json');
  const origin = req.headers.origin;
  if (origin !== undefined && origin !== `http://127.0.0.1:${port}` && origin !== `http://localhost:${port}`) throw new HttpError(403, 'Origin không được phép');
  const site = req.headers['sec-fetch-site'];
  if (site !== undefined && site !== 'same-origin' && site !== 'none') throw new HttpError(403, 'Yêu cầu cross-site bị chặn');
}

const hostOk = (h) => typeof h === 'string' && /^(127\.0\.0\.1|localhost)(:\d{1,5})?$/i.test(h);

function send(res, status, body, type = 'application/json; charset=utf-8', head = false) {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', ...SEC_HEADERS });
  res.end(head ? undefined : body);
}
const sendJson = (res, status, obj, head = false) => send(res, status, JSON.stringify(obj), undefined, head);

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new HttpError(413, 'Body quá lớn (tối đa 1 MB)')); req.resume(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function serveStatic(req, res, pathname) {
  let rel;
  try { rel = decodeURIComponent(pathname); } catch { return sendJson(res, 400, { error: 'Đường dẫn không hợp lệ' }); }
  if (rel.includes('\0') || rel.includes('\\')) return sendJson(res, 403, { error: 'Đường dẫn bị chặn' });
  if (rel === '/') rel = '/index.html';
  const file = path.resolve(PUBLIC_DIR, `.${rel}`);
  if (file !== PUBLIC_DIR && !file.startsWith(PUBLIC_DIR + path.sep)) return sendJson(res, 403, { error: 'Đường dẫn bị chặn' });
  let st;
  try { st = fs.statSync(file); } catch { return sendJson(res, 404, { error: 'Không tìm thấy' }); }
  if (!st.isFile()) return sendJson(res, 404, { error: 'Không tìm thấy' });
  const type = TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
  return send(res, 200, fs.readFileSync(file), type, req.method === 'HEAD');
}

export async function startServer({ repos, config, knowledgeDir, port, extraRoutes = [], http: httpClient, llm, llmWarnings = [], lumreels, configPath } = {}) {
  // httpClient: tiêm http giả khi test; mặc định createHttp() thật.
  const sharedHttp = httpClient ?? createHttp();
  const match = createRouter(registerRoutes([...createSourceRoutes({ http: sharedHttp }), ...createAutomationRoutes({ http: sharedHttp, ...(configPath ? { configPath } : {}) }), ...createResearchRoutes(), ...createScoringRoutes(), ...createContentRoutes(), ...createExportRoutes({ ...(lumreels ? { lumreels } : {}) }), ...createPerformanceRoutes(), ...extraRoutes]));
  let listenPort = null;
  const ctxBase = { repos, config, knowledgeDir: knowledgeDir ?? config.knowledgeDir, llm: llm ?? createOfflineProvider(), llmWarnings };

  const server = http.createServer(async (req, res) => {
    try {
      if (!hostOk(req.headers.host)) return sendJson(res, 403, { error: 'Host không được phép' });
      if (!ALLOWED_METHODS.has(req.method)) return sendJson(res, 405, { error: 'Method không được hỗ trợ' });
      const url = new URL(req.url, 'http://127.0.0.1');
      const isApi = url.pathname === '/api' || url.pathname.startsWith('/api/');

      if (!isApi) {
        if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: 'Method không được hỗ trợ' });
        return serveStatic(req, res, url.pathname);
      }
      const body = req.method === 'GET' || req.method === 'HEAD' ? '' : await readBody(req);
      const m = match(req.method === 'HEAD' ? 'GET' : req.method, url.pathname);
      if (!m) return sendJson(res, 404, { error: 'Không tìm thấy API' });
      if (m.methodNotAllowed) return sendJson(res, 405, { error: 'Method không được hỗ trợ cho route này' });
      if (MUTATING.has(req.method)) csrfCheck(req, listenPort); // trước mọi handler ghi
      const out = await m.route.handler({ ...ctxBase, params: m.params, query: url.searchParams, body, req });
      if (out && typeof out === 'object' && Number.isInteger(out.status) && 'body' in out) return sendJson(res, out.status, out.body, req.method === 'HEAD');
      return sendJson(res, 200, out ?? null, req.method === 'HEAD');
    } catch (e) {
      if (e instanceof HttpError) {
        if (e.status === 413) res.setHeader('connection', 'close');
        return sendJson(res, e.status, { error: e.message });
      }
      if (e?.code === 'LOCK_TIMEOUT') {
        log('error', 'khoá dữ liệu bị giữ quá lâu', { method: req.method, path: req.url?.split('?')[0], reason: redact(e.message) });
        return sendJson(res, 503, { error: 'Dữ liệu đang bị tiến trình khác giữ khoá; thử lại sau ít giây (nếu kéo dài, xem file .lock trong thư mục data)' });
      }
      log('error', 'lỗi server', { method: req.method, path: req.url?.split('?')[0], stack: redact(String(e?.stack ?? e?.message ?? e)).slice(0, 2000) });
      return sendJson(res, 500, { error: 'Lỗi nội bộ' });
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port ?? config.port, '127.0.0.1', resolve);
  });
  const { port: p } = server.address();
  listenPort = p;
  return {
    url: `http://127.0.0.1:${p}`,
    close: () => new Promise((resolve) => { server.close(() => resolve()); server.closeAllConnections?.(); }),
  };
}
