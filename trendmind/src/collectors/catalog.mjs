// Catalog nguồn, độ tin cậy, dựng collector và xác minh nguồn.
// Nguồn chỉ được thu thập khi enabled && verified && thuộc loại thu thập được (rss/atom, hoặc api hackernews/arxiv/github).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { createFeedCollector } from './feed.mjs';
import { createHackerNewsCollector } from './hackernews.mjs';
import { createArxivCollector } from './arxiv.mjs';
import { createGithubCollector } from './github.mjs';
import { getSecrets } from '../config/index.mjs';
import { redactText, canonicalUrl } from '../util/url.mjs';
import { isPrivateHost } from '../util/net.mjs';

export const DEFAULT_CATALOG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'sources', 'catalog.json');
export const CATALOG_TYPES = ['rss', 'atom', 'api', 'manual-page', 'manual'];
const FEED_TYPES = ['rss', 'atom'];
const API_COLLECTORS = new Set(['hackernews', 'arxiv', 'github']);

const httpUrl = z.string().min(1)
  .refine((u) => { try { const p = new URL(u).protocol; return p === 'http:' || p === 'https:'; } catch { return false; } }, 'URL phải là http(s)')
  .refine((u) => { try { return !isPrivateHost(new URL(u).hostname); } catch { return true; } }, 'địa chỉ nội bộ không được phép');
const tier = z.number().int().min(1).max(3);

const CatalogEntry = z.strictObject({
  id: z.string().regex(/^[a-z0-9][a-z0-9_-]*$/i, 'id chỉ gồm chữ, số, "-", "_"'),
  type: z.enum(CATALOG_TYPES), name: z.string().min(1), url: httpUrl, tier,
  enabled: z.boolean(), verified: z.boolean(), notes: z.string().optional(),
});

// Đọc + validate catalog. Ném Error có thông điệp rõ khi sai (trùng id, URL không phải http(s), ...).
export function loadCatalog(file = DEFAULT_CATALOG) {
  let raw;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { throw new Error(`Không đọc được catalog ${path.basename(file)}: ${e.message}`); }
  const r = z.array(CatalogEntry).safeParse(raw);
  if (!r.success) throw new Error(`Catalog không hợp lệ: ${r.error.issues.map((i) => `${i.path.join('.') || '(gốc)'}: ${i.message}`).join('; ')}`);
  const seen = new Set();
  for (const e of r.data) {
    if (seen.has(e.id)) throw new Error(`Catalog không hợp lệ: trùng id "${e.id}"`);
    seen.add(e.id);
  }
  return r.data;
}

// Thêm mục catalog mới; với mục đã có chỉ làm mới trường do catalog sở hữu (type/name/url),
// KHÔNG đụng enabled/tier/notes/verified (người dùng có thể đã sửa) hay lastOkAt/lastError/failCount.
export async function syncCatalog(repos, entries) {
  const out = { added: 0, updated: 0 };
  for (const e of entries) {
    const cur = repos.sources.get(e.id);
    if (!cur) { await repos.sources.upsert({ ...e, failCount: 0 }); out.added++; continue; }
    if (cur.type !== e.type || cur.name !== e.name || cur.url !== e.url) {
      const next = { ...cur, type: e.type, name: e.name, url: e.url };
      // URL đổi => không thừa hưởng xác minh/bật của URL cũ (trừ 3 API cố định trong code).
      if (cur.url !== e.url && !(e.type === 'api' && API_COLLECTORS.has(e.id))) { next.verified = false; next.enabled = false; }
      await repos.sources.upsert(next);
      out.updated++;
    }
  }
  return out;
}

const BASE = { 1: 90, 2: 70, 3: 50 };
const HISTORY_WINDOW = 10; const HISTORY_MIN = 5; const HISTORY_BONUS = 5;
// Độ tin cậy 0-100: nền theo tier (1:90, 2:70, 3:50) trừ min(40, failCount*8);
// nếu có history (JobRun của nguồn) và >= 5 lần chạy gần nhất, cộng thưởng tối đa +5 theo tỉ lệ ok (partial = 0,5). Kẹp [0,100].
export function reliabilityScore(source, history) {
  let s = (BASE[source?.tier] ?? BASE[3]) - Math.min(40, (source?.failCount ?? 0) * 8);
  if (Array.isArray(history) && history.length >= HISTORY_MIN) {
    const recent = history.slice(-HISTORY_WINDOW);
    const okRate = recent.reduce((a, r) => a + (r.status === 'ok' ? 1 : r.status === 'partial' ? 0.5 : 0), 0) / recent.length;
    s += Math.round(HISTORY_BONUS * okRate);
  }
  return Math.max(0, Math.min(100, s));
}

// Giá trị mặc định cho collector API (chưa có cấu hình riêng trong config).
const HN_DEFAULTS = { minPoints: 50, limit: 60, keywords: ['llm', 'agent', 'openai', 'anthropic', 'gpt', 'claude', 'gemini', 'copilot', 'mcp', 'rag', 'machine learning', 'artificial intelligence'] };
const ARXIV_DEFAULTS = { categories: ['cs.AI', 'cs.CL', 'cs.MA'], maxResults: 25 };
const GITHUB_DEFAULTS = { queries: ['topic:llm', 'topic:ai-agents', 'topic:mcp'], perPage: 20 };

export const isCollectible = (s) => !!s && (FEED_TYPES.includes(s.type) || (s.type === 'api' && API_COLLECTORS.has(s.id)));

// Collector cho một source (bất kể enabled/verified), hoặc null nếu loại không thu thập được.
export function collectorFor(source, config, http) {
  if (!isCollectible(source)) return null;
  if (FEED_TYPES.includes(source.type)) return createFeedCollector({ id: source.id, url: source.url });
  if (source.id === 'hackernews') return createHackerNewsCollector({ http, ...HN_DEFAULTS });
  if (source.id === 'arxiv') return createArxivCollector({ http, ...ARXIV_DEFAULTS });
  const token = config?.github?.token ?? getSecrets().githubToken; // không log token
  return createGithubCollector({ http, token, ...GITHUB_DEFAULTS });
}

// Chỉ nguồn enabled && verified && thu thập được.
export function buildCollectors(repos, config, http) {
  return repos.sources.list()
    .filter((s) => s.enabled && s.verified)
    .map((s) => collectorFor(s, config, http))
    .filter(Boolean);
}

// Tải thử và parse >= 1 item mới đặt verified:true. Thất bại thì KHÔNG đổi bản ghi nguồn.
// Feed dùng respectRobots (trong createFeedCollector). Không lưu Document.
export async function verifySource(repos, http, id, config) {
  const source = repos.sources.get(id);
  if (!source) return { ok: false, itemCount: 0, error: 'không tìm thấy nguồn' };
  const collector = collectorFor(source, config, http);
  if (!collector) return { ok: false, itemCount: 0, error: `loại nguồn "${source.type}" không thu thập được (cần feed rss/atom hoặc API có collector)` };
  let itemCount = 0;
  try {
    for await (const it of collector.fetch({ http, repos, now: new Date().toISOString() })) {
      if (it && typeof it.url === 'string' && typeof it.title === 'string' && it.title.trim()) itemCount++;
      if (collector.kind !== 'feed' && itemCount >= 1) break; // API: một item là đủ, tránh gọi thừa
    }
  } catch (e) {
    return { ok: false, itemCount, error: redactText(String(e?.message ?? e)).slice(0, 300) };
  }
  if (itemCount < 1) return { ok: false, itemCount: 0, error: 'tải được nhưng không parse ra item nào' };
  const fresh = repos.sources.get(id); // đọc lại ngay trước khi ghi để không đè PATCH đồng thời
  if (!fresh || fresh.url !== source.url || fresh.type !== source.type) return { ok: false, itemCount, error: 'nguồn đã bị đổi trong lúc xác minh, hãy chạy lại' };
  await repos.sources.upsert({ ...fresh, verified: true });
  return { ok: true, itemCount };
}

// ---- Thêm nguồn thủ công (dùng chung cho API và CLI) ----
export const NewSourceInput = z.strictObject({
  name: z.string().trim().min(1).max(200), url: httpUrl.max(2048), type: z.enum(['rss', 'atom', 'api', 'manual']), tier,
  notes: z.string().max(1000).optional(),
});

export class SourceError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export const issuesText = (err) => err.issues.map((i) => `${i.path.join('.') || '(gốc)'}: ${i.message}`).join('; ');

export async function addSource(repos, input) {
  const r = NewSourceInput.safeParse(input);
  if (!r.success) throw new SourceError(400, issuesText(r.error));
  const d = r.data;
  const canon = (u) => { try { return canonicalUrl(u); } catch { return u; } }; // hạ chữ thường host, bỏ www/#/"/" cuối
  const target = canon(d.url);
  if (repos.sources.list().some((s) => canon(s.url) === target)) throw new SourceError(409, 'URL này đã có trong danh sách nguồn');
  const rec = {
    id: `src_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`, type: d.type, name: d.name, url: d.url, tier: d.tier,
    enabled: false, verified: false, failCount: 0, ...(d.notes ? { notes: d.notes } : {}),
  };
  return repos.sources.upsert(rec);
}
