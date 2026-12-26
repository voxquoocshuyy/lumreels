// checkScript: kiểm kịch bản bằng code (không tin LLM). Trả Issue[] = {code, severity:'error'|'warning', field, message, span?}.
// Mã issue:
//   missing_field      (error)   trường bắt buộc rỗng / thiếu (kể cả biến thể nền tảng).
//   uncited_claim      (error)   citations rỗng, hoặc trích claim không có trong danh sách claim của chủ đề.
//   unsupported_number (error)   số liệu/%/tiền trong văn bản không xuất hiện trong text hoặc quote evidence của claim ĐƯỢC TRÍCH.
//                      (warning) nếu là năm (1900-2100).
//   sensational        (error)   chứa từ trong bannedWords (so khớp chuẩn hoá + chống lách: ký tự vô hình, dấu, tách chữ).
//   overclaim          (error)   khẳng định tuyệt đối (dùng chung hasOverclaim của scoring; "không chắc chắn" là hedge, không bị bắt).
//   prediction_unhedged(error)   câu có thì tương lai (sẽ / will) không kèm từ giảm nhẹ và script không trích claim kind=prediction.
//   b2a_overstated     (error)   B2A / kinh tế agent được nói như thị trường đã thành hình, không kèm giả thuyết/có thể/chưa...
//   demo_content       (warning) script.demo === true hoặc văn bản chứa "[DEMO]" (để bước export có thể chặn).
//   length             (warning) số từ script30/45/60 ngoài khoảng 50%-130% của 2,2 từ/giây x số giây.
// Quy tắc số (allow-list số KHÔNG phải dữ kiện, mọi thứ còn lại phải khớp claim được trích):
//   - số trần nguyên <= 20 không %/tiền/đơn vị/"lần" (vd "3 bước");
//   - thời lượng: số <= 60 + giây|phút|giờ|sec|min (ngày|tháng <= 31); tuần <= 60;
//   - tỉ lệ/ngày a:b, a/b (cả hai <= 31): 9:16, 24/7, 12/12; "top N", "#N"; đếm danh sách <= 20 (bước|điều|cách|ý|mẹo|phần);
//   - số phiên bản sau tên sản phẩm viết hoa ASCII không đứng đầu câu ("Claude 4.5"); "GPT-5", "v2", "x402" không bị coi là số.
//   Luôn là lỗi nếu không có trong claim: %, tiền (VND/đ/USD/$/đô/tỷ/triệu/nghìn/k/M/B), "lần" (gấp 20 lần), số >= 4 chữ số, số trần > 20.
//   Số mơ hồ như "1.200" được hiểu cả 1,2 và 1200.
// GIỚI HẠN ĐÃ BIẾT (heuristic): số viết bằng chữ chỉ bắt được dạng "<số chữ> phần trăm" và chỉ ở mức WARNING ("ba mươi người" lọt qua);
//   danh sách cho phép có thể bỏ sót biến thể; từ cấm/B2A là regex nên người cố tình lách vẫn có thể qua: cổng duyệt của người là chốt cuối.
import { hasOverclaim } from '../scoring/components.mjs';
import { foldForMatch } from '../util/fold.mjs';
import { mentionsB2A } from '../research/b2a.mjs';

export const WORDS_PER_SECOND = 2.2;
export const LENGTH_RANGE = [0.5, 1.3];
export const SCRIPT_LENGTHS = { script30: 30, script45: 45, script60: 60 };
export const PLATFORMS = ['youtubeShorts', 'facebookReels', 'instagramReels'];
const REQUIRED_TEXT = ['hook3s', 'script30', 'script45', 'script60', 'voiceover', 'caption', 'cta'];
const NUMBER_FIELDS = ['hook3s', 'script30', 'script45', 'script60', 'voiceover', 'caption', 'cta'];

const str = (v) => (typeof v === 'string' ? v : '');
const tidy = (s) => String(s ?? '').normalize('NFKC').replace(/[\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim();
const lower = (s) => tidy(s).toLowerCase();
const wordCount = (s) => tidy(s).split(' ').filter(Boolean).length;

// ---------- số liệu ----------
const UNIT = { '%': 1, percent: 1, 'phần trăm': 1, tỷ: 1e9, tỉ: 1e9, billion: 1e9, triệu: 1e6, million: 1e6, nghìn: 1e3, ngàn: 1e3, thousand: 1e3, k: 1e3, m: 1e6, b: 1e9 };
const NUM_RE = /(?<![\p{L}\p{N}_])(?<!\p{L}-)(\d+(?:[.,]\d+)*)(?:\s?(%|percent|phần trăm)|\s?(tỷ|tỉ|triệu|nghìn|ngàn|billion|million|thousand)|(k|m|b))?(?![\p{L}\p{N}_])/giu;
const CURRENCY_AFTER = /^\s?(?:vnd|vnđ|đ|đồng|usd|đô|dollars?|eur|euro)(?![\p{L}])/iu;
const MULT_AFTER = /^\s?lần(?![\p{L}])/iu;
const TIME_AFTER = /^\s?(giây|phút|giờ|sec|secs|seconds?|min|mins|minutes?|ngày|tháng|tuần)(?![\p{L}\p{N}])/iu;
const LIST_AFTER = /^\s?(?:bước|điều|cách|ý|mẹo|phần)(?![\p{L}])/iu;
const BARE_MAX = 20;

function tokenValues(tok) {
  const seps = tok.match(/[.,]/g) ?? [];
  if (!seps.length) return [Number(tok)];
  const kinds = new Set(seps);
  if (kinds.size === 2) { // lẫn '.' và ',': dấu cuối là thập phân, dấu còn lại là nghìn
    const dec = tok[Math.max(tok.lastIndexOf('.'), tok.lastIndexOf(','))];
    const other = dec === '.' ? ',' : '.';
    return [Number(tok.split(other).join('').replace(dec, '.'))];
  }
  const sep = [...kinds][0];
  const parts = tok.split(sep);
  if (parts.length > 2) return parts.slice(1).every((p) => p.length === 3) ? [Number(parts.join(''))] : []; // 1.200.000 | số phiên bản 3.5.2 -> bỏ
  const [int, frac] = parts;
  const out = [Number(`${int}.${frac}`)];
  if (frac.length === 3 && int.length <= 3 && Number(int) > 0) out.push(Number(int + frac)); // "1.200" có thể là 1200
  return out;
}

// Phiên bản: số 1-2 chữ số (hoặc x.y) ngay sau một tên sản phẩm viết hoa chỉ gồm ASCII, không đứng đầu câu (loại "Tăng 35", "Cho 35").
function isVersion(before, tok) {
  if (!/^\d{1,2}$|^\d{1,2}\.\d$/.test(tok)) return false;
  const m = /(?<![\p{L}\p{N}])[A-Z][A-Za-z0-9]*[\s-]?$/u.exec(before);
  if (!m) return false;
  return !/(?:^|[.!?]\s*)$/.test(before.slice(0, m.index));
}

/** Trích mọi số liệu: [{raw, index, values:number[], pct, year, bare, exempt}]. exempt/bare = số không phải dữ kiện (allow-list ở đầu file). */
export function extractNumbers(text) {
  const t = tidy(text);
  const ratios = [...t.matchAll(/(?<![\d.,])(\d{1,2})[:/](\d{1,2})(?!\d)/g)].filter((r) => Number(r[1]) <= 31 && Number(r[2]) <= 31).map((r) => [r.index, r.index + r[0].length]);
  const out = [];
  for (const m of t.matchAll(NUM_RE)) {
    const base = tokenValues(m[1]);
    if (!base.length) continue;
    const unitWord = (m[2] ?? m[3] ?? m[4])?.toLowerCase();
    const mult = unitWord ? UNIT[unitWord] : 1;
    const pct = m[2] !== undefined;
    const noSep = /^\d+$/.test(m[1]);
    const after = t.slice(m.index + m[0].length);
    const before = t.slice(0, m.index);
    const currency = CURRENCY_AFTER.test(after) || /[$€£]\s?$/.test(before);
    const times = MULT_AFTER.test(after);
    const plain = !unitWord && !currency && !times; // không %, tiền, đơn vị, "lần"
    const n = Number(m[1]);
    const year = !unitWord && noSep && m[1].length === 4 && n >= 1900 && n <= 2100;
    let exempt = false;
    if (plain && !year) {
      const tm = TIME_AFTER.exec(after);
      exempt = ratios.some(([a, b]) => m.index >= a && m.index < b)
        || /(?:\btop|#)\s?$/i.test(before)
        || (noSep && tm && n <= (/^\s?(?:ngày|tháng)/i.test(after) ? 31 : 60))
        || (noSep && n <= BARE_MAX && LIST_AFTER.test(after))
        || isVersion(before, m[1]);
    }
    out.push({
      raw: m[0], index: m.index, values: base.map((v) => v * mult), pct, year, exempt,
      bare: plain && noSep && !year && n <= BARE_MAX,
    });
  }
  return out;
}

// Số viết bằng chữ + "phần trăm" (vd "hai mươi phần trăm"): chỉ cảnh báo, không xác minh được giá trị.
const NUM_WORD = 'không|một|hai|ba|bốn|tư|năm|lăm|sáu|bảy|tám|chín|mười|mươi|trăm|linh|lẻ|nghìn|ngàn|rưỡi';
const WORD_PCT_RE = new RegExp(`(?<![\\p{L}\\p{N}])(?:(?:${NUM_WORD})\\s)+phần trăm(?![\\p{L}\\p{N}])`, 'giu');
export const wordPercents = (text) => [...tidy(text).matchAll(WORD_PCT_RE)].map((m) => m[0]);

const close = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
const supports = (n, pool) => pool.some((c) => (!n.pct || c.pct) && n.values.some((v) => c.values.some((w) => close(v, w))));

// ---------- từ cấm / khẳng định tuyệt đối ----------
const GAP = '[^\\p{L}\\p{N}]*';
const escRe = (c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const BAN_MAP = { 0: 'o', 'ʂ': 's', 'ꜱ': 's' }; // thay thế chữ giống: sh0cking, ʂốc...
const banFold = (x) => [...foldForMatch(x)].map((c) => BAN_MAP[c] ?? c).join('');
const bannedCache = new Map();
// Mỗi từ cấm -> regex trên văn bản đã chuẩn hoá: các ký tự chữ/số cách nhau bởi ký tự không phải chữ/số (chống "s ố c", "s.h.o.c.k"),
// có ranh giới từ hai đầu (nên "social" không dính "soc").
function bannedRegex(word) {
  if (bannedCache.has(word)) return bannedCache.get(word);
  const chars = [...banFold(word)].filter((c) => /[\p{L}\p{N}]/u.test(c));
  const re = chars.length ? new RegExp(`(?<![\\p{L}\\p{N}])${chars.map(escRe).join(GAP)}(?![\\p{L}\\p{N}])`, 'u') : null;
  bannedCache.set(word, re);
  return re;
}
export function findBanned(text, bannedWords) {
  const f = banFold(text);
  for (const w of bannedWords ?? []) {
    const m = bannedRegex(w)?.exec(f);
    if (m) return m[0].trim();
  }
  return null;
}

// "không chắc chắn", "not guaranteed"... là hedge: bỏ cụm này trước khi dò overclaim. Chỉ bỏ dạng viết thẳng (một khoảng trắng);
// biến thể lách (ký tự vô hình, tách chữ) không được bỏ -> vẫn bị bắt (hướng an toàn).
const NEGATED_RE = /(?<![\p{L}\p{N}])(?:không|chưa|chẳng|not|no|never|isn't|aren't|n't)\s(?:phải\s)?(?:chắc chắn|guaranteed|guarantee|certain|certainly|sure)(?![\p{L}\p{N}])/gu;
export const hasOverclaimText = (text) => hasOverclaim(String(text ?? '').normalize('NFC').toLowerCase().replace(NEGATED_RE, ' ') );

// ---------- thì tương lai / B2A ----------
const sentences = (s) => tidy(String(s ?? '').replace(/\n/g, '. ')).split(/(?<=[.!?])\s+/).filter(Boolean);
const FUTURE_RE = /(?<![\p{L}\p{N}])(?:sẽ|will|going to|gonna)(?![\p{L}\p{N}])/u;
const word = (list) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${list.join('|')})(?![\\p{L}\\p{N}])`, 'u');
const HEDGE_RE = word(['có thể', 'giả thuyết', 'dự báo', 'dự đoán', 'có khả năng', 'khả năng', 'nhiều khả năng', 'có lẽ', 'chưa chắc', 'kỳ vọng', 'nếu', 'might', 'may', 'could', 'hypothesis', 'possibly', 'perhaps', 'likely', 'forecast', 'predicted', 'expected', 'if']);
const B2A_HEDGE_RE = word(['giả thuyết', 'có thể', 'dự báo', 'dự đoán', 'giả định', 'kỳ vọng', 'chưa', 'nếu', 'hypothesis', 'hypothetical', 'might', 'may', 'could', 'not yet', 'if']);
const ESTABLISHED_RE = word(['đã trở thành', 'đã thành hình', 'đã hình thành', 'đã thay thế', 'đã bùng nổ', 'đã phổ biến', 'đang thống trị', 'đang thay thế', 'là thị trường', 'thành thị trường', 'thị trường thật', 'thị trường thực', 'thị trường lớn', 'hiện nay phổ biến', 'đang bùng nổ', 'has become', 'have become', 'is already', 'are already', 'already replaced', 'already a market', 'is a real market', 'is a market', 'real market', 'established market', 'mainstream']);
const MARKETISH_RE = word(['thị trường', 'market', 'kinh tế', 'economy', 'agent', 'b2a', 'thương mại', 'commerce']);

// ---------- thu thập văn bản theo trường ----------
function variantText(v) {
  if (typeof v === 'string') return v;
  if (v && typeof v === 'object') return Object.values(v).filter((x) => typeof x === 'string').join(' ');
  return '';
}
const joinList = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').join(' ') : str(v));

function textFields(script) {
  const out = REQUIRED_TEXT.map((f) => [f, str(script[f])]);
  for (const p of PLATFORMS) out.push([`platformVariants.${p}`, variantText(script.platformVariants?.[p])]);
  out.push(['title', str(script.title)], ['hashtags', joinList(script.hashtags)], ['visuals', joinList(script.visuals)]);
  return out;
}

/**
 * checkScript(script, claims, {bannedWords, topic}) -> Issue[]
 * claims: các claim của chủ đề (để biết id nào là claim thật và lấy số liệu từ text + evidence.quote).
 * topic: tuỳ chọn; topic.category === 'agent-economy' bật kiểm b2a_overstated cho MỌI câu.
 */
export function checkScript(script, claims, { bannedWords = [], topic } = {}) {
  const issues = [];
  const add = (code, severity, field, message, span) => issues.push({ code, severity, field, message, ...(span ? { span } : {}) });
  const byId = new Map((claims ?? []).map((c) => [c.id, c]));
  const citations = Array.isArray(script.citations) ? script.citations : [];

  // missing_field
  for (const f of REQUIRED_TEXT) if (!tidy(script[f])) add('missing_field', 'error', f, `Thiếu nội dung: ${f}`);
  if (!Array.isArray(script.hashtags) || !script.hashtags.some((h) => tidy(h))) add('missing_field', 'error', 'hashtags', 'Cần ít nhất một hashtag');
  if (!Array.isArray(script.visuals) || !script.visuals.some((v) => tidy(variantText(v)))) add('missing_field', 'error', 'visuals', 'Cần ít nhất một gợi ý hình ảnh');
  for (const p of PLATFORMS) {
    const v = script.platformVariants?.[p];
    const cap = typeof v === 'string' ? v : v?.caption;
    if (!tidy(cap)) add('missing_field', 'error', `platformVariants.${p}`, `Thiếu caption cho ${p}`);
  }

  if (script.citationsAutofilled === true) add('citations_autofilled', 'warning', 'citations', 'Citations do code tự điền (provider không trích claim hợp lệ): người duyệt cần đối chiếu từng dữ kiện với claim');

  // uncited_claim
  if (!citations.length) add('uncited_claim', 'error', 'citations', 'Chưa trích claim nào: mọi dữ kiện phải gắn với claim đã có evidence');
  for (const id of citations) if (!byId.has(id)) add('uncited_claim', 'error', 'citations', `Trích claim không tồn tại trong chủ đề: ${id}`);

  // số liệu: nguồn hỗ trợ = text + quote evidence của claim ĐƯỢC TRÍCH (và có thật)
  const pool = []; let poolText = '';
  for (const id of citations) {
    const c = byId.get(id);
    if (!c) continue;
    for (const t of [c.text, ...(c.evidence ?? []).map((e) => e.quote)]) { pool.push(...extractNumbers(t)); poolText += ` ${tidy(t).toLowerCase()}`; }
  }
  const fields = textFields(script);
  const textOf = new Map(fields);
  for (const f of NUMBER_FIELDS.concat(PLATFORMS.map((p) => `platformVariants.${p}`))) {
    const seen = new Set();
    for (const n of extractNumbers(textOf.get(f))) {
      if (n.bare || n.exempt || seen.has(n.raw)) continue;
      seen.add(n.raw);
      if (supports(n, pool)) continue;
      add('unsupported_number', n.year ? 'warning' : 'error', f,
        n.year ? `Năm "${n.raw}" không có trong claim được trích` : `Số liệu "${n.raw}" không có trong claim nào được trích (text hoặc evidence)`, n.raw);
    }
    for (const w of new Set(wordPercents(textOf.get(f)))) {
      if (poolText.includes(w.toLowerCase())) continue;
      add('unsupported_number', 'warning', f, `Số viết bằng chữ "${w}" không kiểm chứng tự động được: hãy đối chiếu claim được trích`, w);
    }
  }

  // từ giật gân, khẳng định tuyệt đối, dự đoán không hedge, B2A thổi phồng
  const hasPredictionClaim = citations.some((id) => byId.get(id)?.kind === 'prediction');
  const agentTopic = topic?.category === 'agent-economy';
  for (const [f, text] of fields) {
    if (!tidy(text)) continue;
    const banned = findBanned(text, bannedWords);
    if (banned) add('sensational', 'error', f, `Từ ngữ giật gân bị cấm: "${banned}"`, banned);
    if (hasOverclaimText(text)) add('overclaim', 'error', f, 'Khẳng định tuyệt đối (chắc chắn/guaranteed...): hãy viết thận trọng hơn');
    let pred = null; let b2a = null;
    for (const s of sentences(text)) {
      const l = lower(s);
      if (!pred && !hasPredictionClaim && FUTURE_RE.test(l) && !HEDGE_RE.test(l)) pred = s;
      if (!b2a && (agentTopic || mentionsB2A(s)) && ESTABLISHED_RE.test(l) && (mentionsB2A(s) || MARKETISH_RE.test(l)) && !B2A_HEDGE_RE.test(l)) b2a = s;
    }
    if (pred) add('prediction_unhedged', 'error', f, 'Dự đoán tương lai thiếu từ giảm nhẹ (có thể/dự báo/giả thuyết) và không trích claim dự đoán', pred.slice(0, 120));
    if (b2a) add('b2a_overstated', 'error', f, 'B2A / kinh tế agent là giả thuyết: không viết như thị trường đã thành hình', b2a.slice(0, 120));
  }

  // dữ liệu demo: cảnh báo để bước export có thể chặn
  const demoField = fields.find(([, t]) => /\[demo\]/i.test(t))?.[0];
  if (script.demo === true || demoField) add('demo_content', 'warning', demoField ?? 'demo', 'Script chứa dữ liệu DEMO (không phải thông tin thật): không dùng để xuất/đăng');

  // độ dài
  for (const [f, sec] of Object.entries(SCRIPT_LENGTHS)) {
    const n = wordCount(script[f]);
    if (!n) continue; // thiếu trường đã báo missing_field
    const lo = Math.round(LENGTH_RANGE[0] * WORDS_PER_SECOND * sec); const hi = Math.round(LENGTH_RANGE[1] * WORDS_PER_SECOND * sec);
    if (n < lo || n > hi) add('length', 'warning', f, `${n} từ, ngoài khoảng ${lo}-${hi} từ phù hợp cho ${sec} giây`);
  }
  return issues;
}

export const errorsOf = (issues) => issues.filter((i) => i.severity === 'error');
