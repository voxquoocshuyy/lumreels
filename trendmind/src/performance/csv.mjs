// Parse CSV chỉ số hiệu suất (RFC 4180) + dựng/validate một bản ghi Metric (dùng chung cho CSV và nhập tay).
//
// - Tokenizer một lượt, THỜI GIAN TUYẾN TÍNH: không regex lồng nhau; mỗi ký tự được duyệt O(1) lần
//   (indexOf chỉ tiến về phía trước). Có BOM, CRLF/LF/CR, ô có nháy chứa dấu phẩy/xuống dòng/nháy kép escape (""), NFC.
// - Ô trống -> null (KHÔNG phải 0). Số chỉ nhận dạng thập phân thuần với dấu '.' (không "1,234", không "1e3", không NaN/Infinity).
// - retention/completionRate: nhận 0-1 hoặc 0-100, có thể kèm '%'. Quy ước: có '%' -> chia 100; không có '%' và giá trị > 1
//   -> coi là phần trăm, chia 100; giá trị 0..1 giữ nguyên (nên "1" nghĩa là 100%). Giá trị > 100 bị từ chối.
// - Công thức CSV (=, +, -, @): các ô này chỉ là chuỗi. Ô số bị từ chối vì không khớp định dạng số; ô chữ (publicationId) giữ nguyên
//   dạng văn bản và KHÔNG BAO GIỜ được chèn vào HTML (UI dùng textContent). Thông báo lỗi không lặp lại giá trị ô.
import { PLATFORMS } from '../storage/schemas.mjs';
import { parseDate } from '../util/dates.mjs';

export const MAX_CSV_BYTES = 5 * 1024 * 1024;
export const MAX_CSV_ROWS = 50000;
const MAX_FIELDS = 64;

export class CsvLimitError extends Error {
  constructor(code, message) { super(message); this.name = 'CsvLimitError'; this.code = code; }
}

export const REQUIRED_COLUMNS = ['publicationId', 'platform', 'capturedAt', 'views', 'reach', 'avgWatchTimeS', 'retention', 'completionRate', 'likes', 'comments', 'shares', 'saves', 'followersGained'];
export const METRIC_NUMBER_FIELDS = ['views', 'reach', 'avgWatchTimeS', 'retention', 'completionRate', 'likes', 'comments', 'shares', 'saves', 'followersGained'];
const COUNT_FIELDS = new Set(['views', 'reach', 'likes', 'comments', 'shares', 'saves']);
const RATIO_FIELDS = new Set(['retention', 'completionRate']);
const foldName = (s) => s.normalize('NFC').toLowerCase().replace(/[\s_-]+/g, '');
const COLUMN_BY_FOLD = new Map(REQUIRED_COLUMNS.map((c) => [foldName(c), c]));

const isBreak = (c) => c === 10 || c === 13;
// Số lần xuống dòng vật lý trong s (CRLF = 1).
function countBreaks(s) {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 13) { n++; if (s.charCodeAt(i + 1) === 10) i++; } else if (c === 10) n++;
  }
  return n;
}

// text -> [{ line, fields, error? }]; line = dòng vật lý nơi bản ghi bắt đầu (header = 1). Bỏ dòng trống.
function tokenize(text) {
  const out = []; const n = text.length; let i = 0; let line = 1; let dataRows = 0;
  while (i < n) {
    const startLine = line; const fields = []; let error = null; let inner = 0;
    for (;;) {
      let v;
      if (text.charCodeAt(i) === 34) { // ô có nháy
        const from = i; i++; const parts = []; let closed = false;
        for (;;) {
          const j = text.indexOf('"', i);
          if (j === -1) break;
          parts.push(text.slice(i, j));
          if (text.charCodeAt(j + 1) === 34) { parts.push('"'); i = j + 2; } else { i = j + 1; closed = true; break; }
        }
        if (!closed) { // nháy chưa đóng: nuốt tới hết file
          inner += countBreaks(text.slice(from));
          out.push({ line: startLine, fields: [], error: 'dấu nháy kép chưa được đóng' });
          return out;
        }
        v = parts.join('');
        inner += countBreaks(text.slice(from, i));
        const c = text.charCodeAt(i);
        if (i < n && c !== 44 && !isBreak(c)) { // ký tự lạ ngay sau nháy đóng
          error ??= 'ký tự không hợp lệ sau dấu nháy đóng';
          while (i < n) { const d = text.charCodeAt(i); if (d === 44 || isBreak(d)) break; i++; }
        }
      } else {
        let j = i;
        while (j < n) { const c = text.charCodeAt(j); if (c === 44 || c === 10 || c === 13) break; j++; }
        v = text.slice(i, j); i = j;
      }
      if (fields.length < MAX_FIELDS) fields.push(v); else error ??= `quá ${MAX_FIELDS} cột`;
      if (text.charCodeAt(i) === 44) { i++; if (i >= n) { if (fields.length < MAX_FIELDS) fields.push(''); break; } continue; }
      if (text.charCodeAt(i) === 13) { i++; if (text.charCodeAt(i) === 10) i++; } else if (text.charCodeAt(i) === 10) i++;
      break;
    }
    line += 1 + inner;
    if (!error && fields.length === 1 && fields[0] === '') continue; // dòng trống
    if (out.length > 0 && ++dataRows > MAX_CSV_ROWS) throw new CsvLimitError('too_many_rows', `CSV vượt quá ${MAX_CSV_ROWS} dòng dữ liệu`);
    out.push({ line: startLine, fields, ...(error ? { error } : {}) });
  }
  return out;
}

const NUM = { count: /^\d{1,15}(\.0+)?$/, dec: /^\d{1,9}(\.\d{1,6})?$/, signed: /^-?\d{1,15}(\.0+)?$/, ratio: /^\d{1,3}(\.\d{1,9})?%?$/ };

// Ô -> number | null | {error}. s: chuỗi đã trim ('' = trống).
function parseNumber(field, s) {
  if (s === '') return null;
  if (RATIO_FIELDS.has(field)) {
    if (!NUM.ratio.test(s)) return { error: `cột ${field}: không phải tỷ lệ hợp lệ (0-1, hoặc 0-100, có thể kèm %)` };
    const pct = s.endsWith('%');
    const v = Number(pct ? s.slice(0, -1) : s);
    if (v > 100) return { error: `cột ${field}: giá trị vượt quá 100` };
    return pct || v > 1 ? v / 100 : v;
  }
  const re = COUNT_FIELDS.has(field) ? NUM.count : field === 'followersGained' ? NUM.signed : NUM.dec;
  if (!re.test(s)) return { error: `cột ${field}: không phải số ${COUNT_FIELDS.has(field) ? 'nguyên không âm' : field === 'followersGained' ? 'nguyên' : 'không âm'} hợp lệ (chỉ dùng dấu '.' thập phân, không dấu ngăn nghìn)` };
  const v = Number(s);
  return Number.isFinite(v) ? v : { error: `cột ${field}: số quá lớn` };
}

// raw: object cột -> chuỗi | số | null | undefined. Trả { metric } hoặc { errors: string[] }.
// Dùng chung cho CSV (source 'csv') và nhập tay (source 'manual').
export function buildMetric(raw, source) {
  const errors = []; const m = { schemaVersion: 1 };
  const str = (v) => (v === null || v === undefined ? '' : typeof v === 'string' ? v.normalize('NFC').trim() : typeof v === 'number' ? String(v) : null);
  const pid = str(raw.publicationId);
  if (!pid) errors.push('thiếu publicationId'); else if (pid.length > 200 || /[\u0000-\u001f]/.test(pid)) errors.push('publicationId không hợp lệ'); else m.publicationId = pid;
  const plat = (str(raw.platform) ?? '').toLowerCase();
  if (!PLATFORMS.includes(plat)) errors.push(`platform không hợp lệ (chấp nhận: ${PLATFORMS.join(', ')})`); else m.platform = plat;
  const cap = str(raw.capturedAt);
  const iso = cap && /^\d{4}-\d{2}-\d{2}/.test(cap) ? parseDate(cap) : null;
  if (!iso) errors.push('capturedAt phải là ngày/giờ ISO 8601 hợp lệ (vd 2026-12-01 hoặc 2026-12-01T08:00:00Z)'); else m.capturedAt = iso;
  for (const f of METRIC_NUMBER_FIELDS) {
    const s = str(raw[f]);
    if (s === null) { errors.push(`cột ${f}: kiểu dữ liệu không hợp lệ`); continue; }
    const v = parseNumber(f, s);
    if (v !== null && typeof v === 'object') errors.push(v.error); else m[f] = v;
  }
  if (errors.length) return { errors };
  m.source = source;
  return { metric: m };
}

/**
 * parseMetricsCsv(text) -> { rows: Metric[], lines: number[] (dòng nguồn song song với rows), errors: {line, message}[], warnings: {line, message}[] }
 * Ném CsvLimitError (code 'too_large' | 'too_many_rows') khi vượt giới hạn.
 */
export function parseMetricsCsv(text) {
  const src = String(text ?? '');
  if (Buffer.byteLength(src, 'utf8') > MAX_CSV_BYTES) throw new CsvLimitError('too_large', `CSV vượt quá ${MAX_CSV_BYTES / 1024 / 1024} MB`);
  const recs = tokenize(src.charCodeAt(0) === 0xfeff ? src.slice(1) : src);
  const rows = []; const lines = []; const errors = []; const warnings = [];
  if (!recs.length) return { rows, lines, errors: [{ line: 1, message: 'CSV rỗng: thiếu dòng tiêu đề' }], warnings };
  const head = recs[0];
  if (head.error) return { rows, lines, errors: [{ line: 1, message: `dòng tiêu đề lỗi: ${head.error}` }], warnings };
  const index = new Map(); const dup = [];
  head.fields.forEach((name, i) => {
    const canon = COLUMN_BY_FOLD.get(foldName(name));
    if (!canon) { warnings.push({ line: 1, message: `cột lạ bị bỏ qua: ${name.normalize('NFC').trim().slice(0, 40) || `#${i + 1}`}` }); return; }
    if (index.has(canon)) dup.push(canon); else index.set(canon, i);
  });
  const missing = REQUIRED_COLUMNS.filter((c) => !index.has(c));
  if (missing.length || dup.length) {
    const parts = [];
    if (missing.length) parts.push(`thiếu cột bắt buộc: ${missing.join(', ')}`);
    if (dup.length) parts.push(`cột bị lặp: ${dup.join(', ')}`);
    return { rows, lines, errors: [{ line: 1, message: parts.join('; ') }], warnings };
  }
  for (const rec of recs.slice(1)) {
    if (rec.error) { errors.push({ line: rec.line, message: rec.error }); continue; }
    if (rec.fields.length !== head.fields.length) { errors.push({ line: rec.line, message: `số cột không khớp tiêu đề (có ${rec.fields.length}, cần ${head.fields.length})` }); continue; }
    const raw = {};
    for (const [c, i] of index) raw[c] = rec.fields[i];
    const r = buildMetric(raw, 'csv');
    if (r.errors) { for (const message of r.errors) errors.push({ line: rec.line, message }); continue; }
    rows.push(r.metric); lines.push(rec.line);
  }
  return { rows, lines, errors, warnings };
}
