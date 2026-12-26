// Collector arXiv (API Atom công khai). Chỉ metadata + tóm tắt (<=500 ký tự), không tải PDF/toàn văn.
// Theo hướng dẫn arXiv: tối đa 1 yêu cầu / 3 giây => các truy vấn chạy tuần tự, cách nhau >= 3000ms.
import { parseFeed } from './feed.mjs';
import { log } from '../util/log.mjs';
import { redactText } from '../util/url.mjs';

const API = 'https://export.arxiv.org/api/query';
const GAP_MS = 3000;
const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isWs = (c) => c === ' ' || c === '\n' || c === '\r' || c === '\t';

// Tách từng <entry>...</entry> bằng indexOf (tuyến tính). Entry không đóng bị bỏ.
function* entries(xml) {
  let pos = 0;
  for (;;) {
    const i = xml.indexOf('<entry', pos);
    if (i === -1) return;
    const c = xml.charAt(i + 6);
    if (c !== '>' && !isWs(c)) { pos = i + 6; continue; }
    const j = xml.indexOf('</entry>', i);
    if (j === -1) return;
    yield xml.slice(i, j + 8);
    pos = j + 8;
  }
}

function countAuthors(block) {
  let n = 0; let pos = 0;
  for (;;) {
    const i = block.indexOf('<author', pos);
    if (i === -1) return n;
    pos = i + 7;
    const c = block.charAt(i + 7);
    if (c === '>' || isWs(c)) n++;
  }
}

// Hàm thuần: Atom arXiv -> RawItem[]. Dùng lại parseFeed cho từng entry (an toàn, tuyến tính).
export function parseArxiv(xml) {
  if (typeof xml !== 'string' || !xml) return [];
  const out = [];
  for (const block of entries(xml)) {
    const [it] = parseFeed(`<feed>${block}</feed>`);
    if (!it) continue;
    const m = /^https?:\/\/(?:www\.)?arxiv\.org\/abs\/([^?#\s]+)$/i.exec(it.url);
    if (!m) continue; // chỉ nhận link abs
    const id = m[1].replace(/v\d+$/i, ''); // bỏ phiên bản để URL ổn định giữa các lần chạy
    const item = { url: `https://arxiv.org/abs/${id}`, title: it.title, publisher: 'arXiv', publishedAt: it.publishedAt, updatedAt: it.updatedAt };
    if (it.author) item.author = countAuthors(block) > 1 ? `${it.author} et al.` : it.author;
    if (it.excerpt) item.excerpt = it.excerpt.slice(0, 500);
    out.push(item);
  }
  return out;
}

export function createArxivCollector({ http, categories = [], keywords = [], maxResults = 25, sleep = defaultSleep } = {}) {
  const cats = categories.map((c) => String(c).trim()).filter((c) => /^[A-Za-z0-9.\-]+$/.test(c));
  const kws = keywords.map((k) => String(k).replace(/["\\]/g, ' ').trim()).filter(Boolean);
  const max = Math.max(1, Math.min(100, Math.floor(maxResults) || 25));
  const buildUrl = (cat) => {
    let q = `cat:${cat}`;
    for (const k of kws) q += ` AND all:"${k}"`;
    return `${API}?${new URLSearchParams({ search_query: q, sortBy: 'submittedDate', sortOrder: 'descending', max_results: String(max) })}`;
  };
  return {
    id: 'arxiv', kind: 'api',
    async *fetch(ctx = {}) {
      const h = ctx.http ?? http;
      const seen = new Set(); let failed = 0;
      // Ngữ nghĩa keywords: arXiv = VÀ (mọi từ khoá); HN = HOẶC.
      let first = true; let firstReason = '';
      for (const cat of cats) {
        if (!first) await sleep(GAP_MS); // >=3s giữa MỌI hai yêu cầu, kể cả sau yêu cầu lỗi
        first = false;
        let r;
        try { r = await h.get(buildUrl(cat), { retries: 0 }); } catch (e) { // không retry nội bộ (có thể < 3s)
          const reason = redactText(String(e?.message ?? e)).slice(0, 200);
          log('warn', 'arXiv: truy vấn lỗi, thử truy vấn kế tiếp', { cat, reason });
          firstReason ||= reason; failed++; continue;
        }
        for (const it of parseArxiv(r.text)) {
          if (seen.has(it.url)) continue;
          seen.add(it.url);
          yield it;
        }
      }
      // Lỗi từng phần vẫn phải lộ ra (item đã yield được giữ => runCollector ghi 'partial', lastError, failCount).
      if (failed > 0) throw new Error(failed === cats.length ? `arXiv: toàn bộ ${failed} truy vấn đều lỗi (${firstReason})` : `arXiv: ${failed}/${cats.length} truy vấn lỗi (${firstReason})`);
    },
  };
}
