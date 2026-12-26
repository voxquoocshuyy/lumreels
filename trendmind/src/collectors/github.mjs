// Collector GitHub Search API. Không scrape github.com/trending (không có API chính thức).
// "Trending" = tăng sao: so sánh metrics.stars giữa các lần chạy (do Task 10 làm). Lưu ý: dedupe theo canonicalUrl
// nên các lần chạy lặp không thêm Document mới => Task 10 cần cách riêng để lưu snapshot metrics.
import { log } from '../util/log.mjs';
import { parseDate } from '../util/dates.mjs';

const API = 'https://api.github.com/search/repositories';

const str = (v, max = 500) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
const num = (v) => (Number.isFinite(v) && v >= 0 ? v : 0);

// Hàm thuần: JSON search -> RawItem[].
export function parseGithubSearch(json) {
  const items = json && Array.isArray(json.items) ? json.items : [];
  const out = [];
  for (const r of items) {
    if (!r || typeof r !== 'object') continue;
    const url = typeof r.html_url === 'string' && r.html_url.length <= 2048 ? str(r.html_url, 2048) : undefined; // quá dài => bỏ, không cắt (URL cắt sẽ sai)
    const title = str(r.full_name, 500);
    if (!url || !title || !/^https?:\/\//i.test(url)) continue;
    const item = { url, title, publisher: 'GitHub', publishedAt: parseDate(r.created_at), updatedAt: parseDate(r.pushed_at), metrics: { stars: num(r.stargazers_count), forks: num(r.forks_count) } };
    const ex = str(r.description); if (ex) item.excerpt = ex.slice(0, 500);
    const owner = str(r.owner?.login, 200); if (owner) item.author = owner;
    out.push(item);
  }
  return out;
}

function resetText(headers) {
  const s = Number(headers?.['x-ratelimit-reset']);
  const d = Number.isFinite(s) && s > 0 ? new Date(s * 1000) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toISOString() : 'không rõ';
}

export function createGithubCollector({ http, token, queries = [], perPage = 20 } = {}) {
  const per = Math.max(1, Math.min(100, Math.floor(perPage) || 20));
  const qs = queries.map((q) => String(q).trim()).filter(Boolean);
  return {
    id: 'github', kind: 'api',
    async *fetch(ctx = {}) {
      const h = ctx.http ?? http;
      const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
      if (token) headers.Authorization = `Bearer ${token}`; // không bao giờ log token
      const seen = new Set();
      for (const q of qs) {
        const url = `${API}?${new URLSearchParams({ q, sort: 'stars', order: 'desc', per_page: String(per) })}`;
        let r;
        try { r = await h.get(url, { headers }); } catch (e) {
          const st = e?.status;
          if (st === 429 || (st === 403 && e.headers?.['x-ratelimit-remaining'] === '0')) {
            const reset = resetText(e.headers);
            throw new Error(`GitHub rate limit (HTTP ${st}), dừng (không gọi thêm truy vấn); ${reset === 'không rõ' ? 'thời điểm reset không rõ' : `reset lúc ${reset}`}`);
          }
          if (st === 403) {
            const ra = Number(e.headers?.['retry-after']);
            throw new Error(`GitHub HTTP 403 (từ chối truy cập hoặc giới hạn tốc độ)${Number.isFinite(ra) && ra >= 0 ? `; retry-after ${ra}s` : ''}`);
          }
          throw e;
        }
        for (const it of parseGithubSearch(JSON.parse(r.text))) {
          if (seen.has(it.url)) continue;
          seen.add(it.url);
          yield it;
        }
        if (r.headers?.['x-ratelimit-remaining'] === '0') {
          log('warn', 'GitHub hết rate limit', { reset: resetText(r.headers) });
          throw new Error(`GitHub rate limit đã hết, dừng sớm; reset lúc ${resetText(r.headers)}`);
        }
      }
    },
  };
}
