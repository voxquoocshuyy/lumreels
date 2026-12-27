// Sổ đo thử nghiệm: gom chỉ số theo format, trụ cột, độ dài và cảnh báo lặp khung. Hàm thuần, không I/O.
export const MIN = 5;
export const MOC = ['24h', '7d', '28d'];
/** Ngưỡng tự đặt để thử nghiệm, KHÔNG phải chuẩn của YouTube. [khởi điểm, đáng làm tiếp] */
export const KPI = { viewed: [60, 70], apv: [70, 85], subsPer1k: [2, 5] };

export function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false; const s = String(text).replace(/^\uFEFF/, '');
  const end = () => { row.push(cell); cell = ''; }, line = () => { end(); rows.push(row); row = []; };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; } else if (c === '"') q = true; else if (c === ',') end(); else if (c === '\n') line(); else if (c !== '\r') cell += c;
  }
  if (cell || row.length) line();
  const [head, ...body] = rows.map((r, i) => [r, i + 1]).filter(([r]) => r.length > 1 || r[0].trim());
  if (!head) return [];
  return body.map(([r, n]) => { if (r.length !== head[0].length) throw new Error(`dòng ${n}: có ${r.length} cột, cần ${head[0].length}`); return Object.fromEntries(head[0].map((h, i) => [h.trim(), r[i].trim()])); });
}
export function median(xs) { const v = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b), m = v.length >> 1; return v.length ? (v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2) : null; }
const num = (r, k) => { if (!r[k]) return null; const v = Number(r[k]); if (!Number.isFinite(v) || v < 0) throw new Error(`video ${r.video}: ${k} không phải số ("${r[k]}")`); return v; };
export const lengthBand = (s) => (Number(s) <= 20 ? 'tới 20 giây' : Number(s) <= 35 ? '21-35 giây' : Number(s) <= 47 ? '36-47 giây' : 'từ 48 giây');

export function report(videos, metrics, moc = '7d') {
  const by = new Map(videos.map((v) => [v.video, v])), seen = new Set(), rows = [];
  for (const m of metrics) {
    if (!by.has(m.video)) throw new Error(`chỉ số của video ${m.video} nhưng video này không có trong sổ`);
    if (!MOC.includes(m.moc)) throw new Error(`video ${m.video}: mốc "${m.moc}" không hợp lệ (${MOC.join(', ')})`);
    const key = `${m.video}|${m.moc}`; if (seen.has(key)) throw new Error(`video ${m.video}: mốc ${m.moc} bị trùng`); seen.add(key);
    const views = num(m, 'luot_xem'), subs = num(m, 'dang_ky_moi'), r = { v: by.get(m.video), views, viewed: num(m, 'dung_xem_pct'), apv: num(m, 'xem_tb_pct'), subsPer1k: views && subs !== null ? (subs / views) * 1000 : null };
    if (m.moc === moc) rows.push(r);
  }
  const groups = [];
  for (const [name, f] of [['format', (v) => v.format], ['trụ cột', (v) => v.tru_cot], ['độ dài', (v) => lengthBand(v.giay)]]) {
    const g = Map.groupBy(rows, (r) => f(r.v));
    for (const [key, rs] of g) {
      const s = Object.fromEntries(['views', 'viewed', 'apv', 'subsPer1k'].map((k) => [k, median(rs.map((r) => r[k]))])), ks = Object.keys(KPI), enough = rs.length >= MIN;
      const verdict = !enough ? `chưa đủ ${MIN} video` : ks.some((k) => s[k] === null) ? 'thiếu số đo' : ks.every((k) => s[k] >= KPI[k][1]) ? 'đáng làm tiếp' : ks.some((k) => s[k] < KPI[k][0]) ? 'dưới mức khởi điểm' : 'theo dõi thêm';
      groups.push({ by: name, key, n: rs.length, enough, ...s, verdict });
    }
  }
  return { moc, measured: rows.length, total: videos.length, groups };
}
/** Năm video gần nhất có đang lặp cùng một khung không. */
export function variety(videos) {
  const last = videos.slice(-MIN), out = []; if (last.length < MIN) return out;
  const kinds = (f) => new Set(last.map(f)).size, top = (f) => Math.max(...Map.groupBy(last, f).values().map((x) => x.length));
  if (kinds((v) => v.format) < 2) out.push(`${MIN} video gần nhất cùng một format: đổi ít nhất một`);
  if (kinds((v) => lengthBand(v.giay)) < 2) out.push(`${MIN} video gần nhất cùng một mức độ dài: chưa so được ngắn với dài`);
  if (top((v) => v.ket) > 3) out.push(`quá 3 trong ${MIN} video gần nhất dùng cùng kiểu kết: đổi kiểu khác`);
  return out;
}
