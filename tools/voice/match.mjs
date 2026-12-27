// So lời máy nghe được (ASR) với lời kịch bản. Hàm thuần, không I/O.
const D = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'];

/** Số nguyên 0..999999 -> chữ tiếng Việt chuẩn hoá (mốt->một, tư->bốn, lăm->năm để so không lệ thuộc biến thể). */
export function numToVi(n) {
  n = Number(n);
  if (n < 10) return D[n];
  if (n < 20) return `mười${n % 10 ? ` ${D[n % 10]}` : ''}`;
  if (n < 100) return `${D[Math.floor(n / 10)]} mươi${n % 10 ? ` ${D[n % 10]}` : ''}`;
  if (n < 1000) { const r = n % 100; return `${D[Math.floor(n / 100)]} trăm${r ? ` ${r < 10 ? `lẻ ${D[r]}` : numToVi(r)}` : ''}`; }
  const r = n % 1000;
  return `${numToVi(Math.floor(n / 1000))} nghìn${r ? ` ${r < 100 ? 'không trăm ' : ''}${numToVi(r)}` : ''}`;
}

const VARIANT = { mốt: 'một', tư: 'bốn', lăm: 'năm', nhăm: 'năm', linh: 'lẻ', ngàn: 'nghìn', bẩy: 'bảy', mỹ: 'mĩ' };

/** Giọng VieNeu đọc các phụ âm đầu này giống hệt nhau (đã đối chiếu phiên âm sea_g2p), máy nghe không thể phân biệt chính tả. */
const sound = (w) => w.replace(/^tr/u, 'ch').replace(/^x/u, 's').replace(/^gi(?=[aàáảãạăằắẳẵặâầấẩẫậeèéẻẽẹêềếểễệoòóỏõọôồốổỗộơờớởỡợuùúủũụưừứửữự])/u, 'd');

/**
 * Chữ -> mảng token để so. aliases: { 'Citi': ['city'] } = các cách ASR viết cùng một âm đúng.
 * "AI" (ây-ai) giữ thành token riêng <ai>: nghe ra "ai" thường (từ hỏi "ai") là SAI.
 */
export function tokens(text, aliases = {}) {
  let s = ` ${String(text).normalize('NFC')} `;
  const names = Object.entries(aliases).flatMap(([k, v]) => [k, ...v].map((x) => [x, k])).sort((a, b) => b[0].length - a[0].length);
  const esc = (x) => x.normalize('NFC').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const [x, k] of names) s = s.replace(new RegExp(`(?<![\\p{L}\\p{N}§])${esc(x)}(?![\\p{L}\\p{N}])`, 'giu'), ` §${k.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')} `);
  s = s.replace(/(?<![\p{L}\p{N}])(?:AI|A\.\s?I\.?|A I|[ÂÊ]y[ -]ai)(?![\p{L}\p{N}])/gu, ' §ai ').replace(/(?<![\p{L}\p{N}])ây[ -]ai(?![\p{L}\p{N}])/gu, ' §ai ');
  s = s.toLowerCase()
    .replace(/(?<![\d.,])([1-9]\d{0,2})((?:\.\d{3})+)(?![\d.,]*\d)/g, (_, a, b) => a + b.replaceAll('.', ''))
    .replace(/(\d+)[.,](\d+)\s*%/g, (_, a, b) => ` ${numToVi(a)} phẩy ${[...b].map((c) => D[+c]).join(' ')} phần trăm `)
    .replace(/(\d+)\s*%/g, (_, a) => ` ${numToVi(a)} phần trăm `)
    .replace(/(\d+),(\d+)/g, (_, a, b) => ` ${numToVi(a)} phẩy ${[...b].map((c) => D[+c]).join(' ')} `)
    .replace(/\d+/g, (a) => ` ${a.length > 6 ? [...a].map((c) => D[+c]).join(' ') : numToVi(a)} `);
  return s.replace(/[^\p{L}\p{N}§]+/gu, ' ').trim().split(' ').filter(Boolean).map((w) => sound(VARIANT[w] ?? w));
}

/** So từng token (khoảng cách sửa). Trả { ok, errors, missing[], extra[], score 0..1 }. */
export function compareLine(expected, heard, aliases = {}) {
  const a = tokens(expected, aliases), b = tokens(heard, aliases), m = a.length, n = b.length;
  const d = Array.from({ length: m + 1 }, (_, i) => Array.from({ length: n + 1 }, (_, j) => (i ? (j ? 0 : i) : j)));
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  const missing = [], extra = [];
  for (let i = m, j = n; i || j;) {
    if (i && j && a[i - 1] === b[j - 1] && d[i][j] === d[i - 1][j - 1]) { i--; j--; } else if (i && j && d[i][j] === d[i - 1][j - 1] + 1) { missing.unshift(a[--i]); extra.unshift(b[--j]); } else if (i && d[i][j] === d[i - 1][j] + 1) missing.unshift(a[--i]); else extra.unshift(b[--j]);
  }
  return { ok: d[m][n] === 0 && m > 0, errors: d[m][n], missing, extra, score: m ? Math.max(0, 1 - d[m][n] / m) : 0 };
}

/** Âm tiết/giây: câu đọc quá vội thì người nghe không kịp. */
export const tooFast = (text, dur, aliases) => dur > 0 && tokens(text, aliases).length / dur > 6.5;
