// Parser RSS 2.0 + Atom tối thiểu, an toàn và TUYẾN TÍNH: chỉ dùng indexOf/quét một lượt, không regex lồng/backtrack
// trên đầu vào không giới hạn. Không DTD, không mở rộng entity tuỳ chỉnh, không tải tài nguyên ngoài.
import { parseDate } from '../util/dates.mjs';
import { log } from '../util/log.mjs';

const EXCERPT_MAX = 500;
const MAX_TAG = 8192; // văn bản thẻ mở tối đa; dài hơn coi là hỏng
export const MAX_ITEMS = 500; // phần còn lại bị bỏ qua + cảnh báo
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', copy: '©' };

// Một lượt duy nhất: kết quả không bị giải mã lần hai. Entity lạ (kể cả khai báo trong DOCTYPE) để nguyên. Lượng từ có chặn.
function decodeEntities(s) {
  if (!s.includes('&')) return s;
  return s.replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([A-Za-z][A-Za-z0-9]{1,10}));/g, (m, dec, hex, name) => {
    if (name) return Object.hasOwn(NAMED, name) ? NAMED[name] : m;
    const cp = dec !== undefined ? Number(dec) : parseInt(hex, 16);
    if (!Number.isInteger(cp) || cp < 1 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return m;
    return String.fromCodePoint(cp);
  });
}

// ASCII-lower giữ nguyên độ dài (toLowerCase có thể đổi độ dài với ký tự Unicode) để dùng chung chỉ số.
const lower = (s) => s.replace(/[A-Z]+/g, (m) => m.toLowerCase());

// Xoá các đoạn open...close. Không thấy close => bỏ phần còn lại (đầu vào hỏng). Tuyến tính.
function stripSpans(s, open, close) {
  if (!s.includes(open)) return s;
  let out = ''; let pos = 0;
  for (;;) {
    const i = s.indexOf(open, pos);
    if (i === -1) return out + s.slice(pos);
    const j = s.indexOf(close, i + open.length);
    out += s.slice(pos, i);
    if (j === -1) return out;
    pos = j + close.length;
  }
}

function stripDoctype(s) {
  const lc = lower(s);
  let out = ''; let pos = 0;
  for (;;) {
    const i = lc.indexOf('<!doctype', pos);
    if (i === -1) return out + s.slice(pos);
    out += s.slice(pos, i);
    const gt = s.indexOf('>', i);
    if (gt === -1) return out;
    // '[' chỉ có nghĩa nếu nằm trước '>' đầu tiên: giới hạn tìm kiếm trong [i, gt) để giữ tuyến tính.
    const br = s.slice(i, gt).indexOf('[');
    let end = gt;
    if (br !== -1) { const cb = s.indexOf(']', i + br); end = cb === -1 ? -1 : s.indexOf('>', cb); }
    if (end === -1) return out;
    pos = end + 1;
  }
}

// Nội dung thẻ: phần CDATA giữ nguyên, phần còn lại giải mã entity. Tuyến tính. cdata=true nếu có CDATA.
function unwrap(inner) {
  let cdata = false; let out = ''; let pos = 0;
  for (;;) {
    const i = inner.indexOf('<![CDATA[', pos);
    if (i === -1) break;
    const j = inner.indexOf(']]>', i + 9);
    if (j === -1) break; // CDATA không đóng: phần còn lại coi là văn bản thường
    out += decodeEntities(inner.slice(pos, i)) + inner.slice(i + 9, j);
    pos = j + 3; cdata = true;
  }
  return { text: out + decodeEntities(inner.slice(pos)), cdata };
}

// Bỏ thẻ <...>. '<' không có '>' phía sau được giữ như văn bản. Tuyến tính.
function stripTags(s) {
  let out = ''; let pos = 0;
  for (;;) {
    const i = s.indexOf('<', pos);
    if (i === -1) return out + s.slice(pos);
    const j = s.indexOf('>', i);
    if (j === -1) return out + s.slice(pos);
    out += `${s.slice(pos, i)} `; pos = j + 1;
  }
}
const hasMarkup = (s) => { const i = s.indexOf('<'); return i !== -1 && s.indexOf('>', i) !== -1; };
const squash = (s) => s.replace(/\s+/g, ' ').trim();

// Vị trí '>' đóng thẻ mở bắt đầu tại i. Quét tối đa MAX_TAG ký tự và dừng ở '<' kế tiếp (thẻ hỏng) => -1.
// Mỗi ký tự bị quét bởi nhiều nhất một thẻ (vì dừng ở '<'), nên tổng chi phí tuyến tính.
function tagEnd(s, i) {
  const lim = Math.min(s.length, i + MAX_TAG);
  for (let k = i + 1; k < lim; k++) {
    const c = s.charCodeAt(k);
    if (c === 62) return k;
    if (c === 60) return -1;
  }
  return -1;
}

// Tìm thẻ đầu tiên `<name ...>inner</name>` (name đã lowercase). Trả {attrs, inner|null(self-closing)} hoặc null.
function findTag(s, lc, name) {
  const open = `<${name}`; let pos = 0;
  for (;;) {
    const i = lc.indexOf(open, pos);
    if (i === -1) return null;
    const c = lc.charAt(i + open.length);
    if (c !== '>' && c !== '/' && !/\s/.test(c)) { pos = i + 1; continue; }
    const gt = tagEnd(s, i);
    if (gt === -1) { pos = i + 1; continue; }
    const attrs = s.slice(i + open.length, gt);
    if (attrs.endsWith('/')) return { attrs, inner: null };
    const close = lc.indexOf(`</${name}`, gt + 1);
    if (close === -1) return null;
    return { attrs, inner: s.slice(gt + 1, close) };
  }
}
const tagInner = (s, lc, name) => findTag(s, lc, name)?.inner ?? null;

function plain(inner) {
  if (inner === null) return undefined;
  const t = squash(stripTags(unwrap(inner).text));
  return t || undefined;
}

function excerptOf(inner) {
  if (inner === null) return undefined;
  const { text, cdata } = unwrap(inner);
  const markup = hasMarkup(text);
  let t = squash(stripTags(text));
  if (cdata || markup) t = squash(decodeEntities(t)); // thân HTML (CDATA hoặc HTML đã escape) vẫn mang entity (&amp;)
  return t ? t.slice(0, EXCERPT_MAX) : undefined;
}

function attr(attrs, name) {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(attrs);
  return m ? decodeEntities(m[1] ?? m[2]) : null;
}

function isHttpUrl(u) { try { const p = new URL(u).protocol; return p === 'http:' || p === 'https:'; } catch { return false; } }

function linkOf(block, lc) {
  let fallback = null; let noClose = false; let pos = 0;
  for (;;) {
    const i = lc.indexOf('<link', pos);
    if (i === -1) return fallback;
    pos = i + 5;
    const c = lc.charAt(i + 5);
    if (c !== '>' && c !== '/' && !/\s/.test(c)) continue;
    const gt = tagEnd(block, i);
    if (gt === -1) continue;
    const attrs = block.slice(i + 5, gt);
    const href = attr(attrs, 'href');
    if (href !== null) {
      if ((attr(attrs, 'rel') ?? 'alternate').toLowerCase() === 'alternate') return href.trim();
      continue;
    }
    if (fallback === null && !noClose && !attrs.endsWith('/')) {
      const close = lc.indexOf('</link', gt + 1);
      if (close === -1) noClose = true; else fallback = unwrap(block.slice(gt + 1, close)).text.trim();
    }
  }
}

function guidUrl(block, lc) {
  const t = findTag(block, lc, 'guid');
  if (!t || t.inner === null) return null;
  if ((attr(t.attrs, 'isPermaLink') ?? 'true').toLowerCase() === 'false') return null;
  return unwrap(t.inner).text.trim();
}

function authorOf(block, lc) {
  const dc = plain(tagInner(block, lc, 'dc:creator'));
  if (dc) return dc;
  const a = tagInner(block, lc, 'author');
  if (a === null) return undefined;
  const name = plain(tagInner(a, lower(a), 'name'));
  return name ?? plain(a);
}

// Tìm các khối <item>/<entry> bằng indexOf; trả {blocks:[{block,lc}], head}. Khối không đóng bị bỏ.
function splitBlocks(src, lc) {
  const blocks = []; let head = ''; let pos = 0; let headPos = 0;
  const next = { item: lc.indexOf('<item', 0), entry: lc.indexOf('<entry', 0) };
  const closable = { item: true, entry: true };
  for (;;) {
    let name = null;
    for (const n of ['item', 'entry']) {
      if (next[n] !== -1 && next[n] < pos) next[n] = lc.indexOf(`<${n}`, pos);
      if (next[n] !== -1 && (name === null || next[n] < next[name])) name = n;
    }
    if (name === null) break;
    const i = next[name]; const afterName = i + name.length + 1;
    const c = lc.charAt(afterName);
    if (c !== '>' && !/\s/.test(c)) { pos = i + 1; continue; }
    const gt = tagEnd(src, i);
    if (gt === -1) { pos = i + 1; continue; }
    if (!closable[name]) { pos = gt + 1; continue; }
    const close = lc.indexOf(`</${name}`, gt + 1);
    if (close === -1) { closable[name] = false; pos = gt + 1; continue; } // sau đó cũng không thể đóng
    head += src.slice(headPos, i);
    blocks.push({ block: src.slice(gt + 1, close), lc: lc.slice(gt + 1, close) });
    const cgt = src.indexOf('>', close);
    pos = headPos = cgt === -1 ? src.length : cgt + 1;
    if (cgt === -1) break;
  }
  head += src.slice(headPos);
  return { blocks, head };
}

export function parseFeed(xml, info) {
  if (typeof xml !== 'string' || !xml) return [];
  // Bỏ comment, PI, DOCTYPE (kể cả subset nội bộ). Không bao giờ mở rộng entity khai báo trong đó.
  const src = stripDoctype(stripSpans(stripSpans(xml, '<!--', '-->'), '<?', '?>'));
  const lc = lower(src);
  const { blocks, head } = splitBlocks(src, lc);
  const publisher = plain(tagInner(head, lower(head), 'title'));
  const out = [];
  let used = 0;
  for (const { block, lc: blc } of blocks) {
    if (++used > MAX_ITEMS) { if (info) { info.truncated = true; info.totalBlocks = blocks.length; } log('warn', 'feed vượt giới hạn số item, bỏ phần còn lại', { limit: MAX_ITEMS, total: blocks.length }); break; }
    let url = linkOf(block, blc);
    if (!url || !isHttpUrl(url)) { const g = guidUrl(block, blc); url = g && isHttpUrl(g) ? g : null; }
    if (!url) continue;
    const title = plain(tagInner(block, blc, 'title'));
    if (!title) continue;
    const updated = tagInner(block, blc, 'updated') ?? tagInner(block, blc, 'dc:modified');
    const dateRaw = [tagInner(block, blc, 'pubdate'), tagInner(block, blc, 'dc:date'), tagInner(block, blc, 'published')]
      .find((v) => v !== null && unwrap(v).text.trim() !== '');
    const item = {
      url, title,
      publishedAt: dateRaw === undefined ? null : parseDate(unwrap(dateRaw).text.trim()),
      updatedAt: updated === null ? null : parseDate(unwrap(updated).text.trim()),
    };
    if (publisher) item.publisher = publisher;
    const author = authorOf(block, blc); if (author) item.author = author;
    const ex = excerptOf(tagInner(block, blc, 'description') ?? tagInner(block, blc, 'summary') ?? tagInner(block, blc, 'content:encoded') ?? tagInner(block, blc, 'content'));
    if (ex) item.excerpt = ex;
    out.push(item);
  }
  return out;
}

export function createFeedCollector({ id, url }) {
  return {
    id, kind: 'feed',
    async *fetch({ http, report }) {
      const r = await http.get(url, { respectRobots: true });
      if (r.warnings?.length) report?.({ warning: r.warnings.join('; ').slice(0, 200) });
      if (r.notModified) return;
      const info = {};
      const items = parseFeed(r.text, info);
      if (info.truncated) report?.({ truncated: true });
      yield* items;
      if (items.length === 0) { const e = new Error('feed parsed to 0 items'); e.partial = true; throw e; }
    },
  };
}
