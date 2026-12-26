// Collector Hacker News (API Firebase công khai). Chỉ lấy metadata; không tải trang đích.
import { log } from '../util/log.mjs';
import { redactText } from '../util/url.mjs';

const BASE = 'https://hacker-news.firebaseio.com/v0';
const CONCURRENCY = 5;
const MAX_LIMIT = 500;
const MIN_TIME = 0; const MAX_TIME = 4102444800; // 2100-01-01, chặn số vô lý

// Hàm thuần: JSON item HN -> RawItem | null (bỏ dead/deleted/không phải story).
export function parseHnItem(json) {
  if (!json || typeof json !== 'object') return null;
  if (json.type !== 'story' || json.dead === true || json.deleted === true) return null;
  if (!Number.isSafeInteger(json.id) || json.id <= 0) return null;
  if (typeof json.title !== 'string' || !json.title.trim()) return null;
  const hasUrl = typeof json.url === 'string' && json.url.trim().length <= 2048 && /^https?:\/\//i.test(json.url.trim());
  const t = json.time;
  const publishedAt = Number.isInteger(t) && t > MIN_TIME && t < MAX_TIME ? new Date(t * 1000).toISOString() : null;
  const num = (v) => (Number.isFinite(v) && v >= 0 ? v : 0);
  return {
    url: hasUrl ? json.url.trim() : `https://news.ycombinator.com/item?id=${json.id}`,
    title: json.title.trim().slice(0, 500),
    publisher: 'Hacker News',
    ...(typeof json.by === 'string' && json.by ? { author: json.by.slice(0, 200) } : {}),
    publishedAt,
    updatedAt: null,
    metrics: { points: num(json.score), comments: num(json.descendants) },
  };
}

// Ngữ nghĩa keywords: HN = HOẶC (khớp bất kỳ từ khoá); arXiv = VÀ (mọi từ khoá phải khớp, đưa vào truy vấn).
export function createHackerNewsCollector({ http, minPoints = 50, keywords = [], limit = 60 } = {}) {
  const kws = keywords.map((k) => String(k).trim().toLowerCase()).filter(Boolean);
  const n = Math.max(1, Math.min(MAX_LIMIT, Math.floor(limit) || 60));
  const matches = (it) => kws.length === 0 || kws.some((k) => `${it.title}\n${it.url}`.toLowerCase().includes(k));
  return {
    id: 'hackernews', kind: 'api',
    async *fetch(ctx = {}) {
      const h = ctx.http ?? http;
      const top = JSON.parse((await h.get(`${BASE}/topstories.json`)).text);
      if (!Array.isArray(top)) throw new Error('topstories.json không phải mảng');
      const ids = top.filter((x) => Number.isSafeInteger(x) && x > 0).slice(0, n);
      let ok = 0; let failed = 0;
      const results = new Array(ids.length);
      let next = 0;
      const worker = async () => {
        while (next < ids.length) {
          const i = next++;
          try { results[i] = JSON.parse((await h.get(`${BASE}/item/${ids[i]}.json`)).text); ok++; } catch (e) {
            failed++;
            log('warn', 'HN: bỏ qua item lỗi', { id: ids[i], reason: redactText(String(e?.message ?? e)).slice(0, 200) });
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, ids.length) }, worker));
      if (ids.length > 0 && ok === 0) throw new Error(`HN: toàn bộ ${failed} lần lấy item đều lỗi`);
      for (const json of results) {
        const it = parseHnItem(json);
        if (!it || it.metrics.points < minPoints || !matches(it)) continue;
        yield it;
      }
      // Lỗi từng item vẫn phải lộ ra (mẫu arXiv): item đã yield được giữ, run ghi 'partial'.
      if (failed > 0) throw new Error(`HN: ${failed}/${ids.length} lần lấy item lỗi`);
    },
  };
}
