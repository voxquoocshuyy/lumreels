// Thành phần điểm: Momentum + Credibility tính từ DỮ LIỆU; Growth/Business/Viral/Differentiation do LLM đề xuất
// hoặc luật offline (cùng một hàm thuần ruleSuggest). Không bịa số: thiếu dữ liệu thì ghi rõ trong rationale.
import { reliabilityScore } from '../collectors/catalog.mjs';
import { foldForMatch } from '../util/fold.mjs';

const DAY = 86_400_000;
export const clamp = (x, lo = 0, hi = 100) => Math.min(hi, Math.max(lo, x));

// Từ khẳng định tuyệt đối bị cấm trong rationale. So khớp trên văn bản đã chuẩn hoá (foldForMatch: NFKC, bỏ ký tự vô hình,
// bỏ dấu, đ->d, chữ giống Latin), theo RANH GIỚI TỪ nhận biết Unicode; khoảng trắng/gạch nối/_ giữa các từ tương đương.
// "uncertain"/"uncertainty" không khớp "certain" (có chữ đứng trước/sau).
export const OVERCLAIM_WORDS = ['chắc chắn', 'guaranteed', 'guarantee', 'sure to', 'certain', 'certainly', 'definitely', 'without a doubt', 'chắc 100%', '100% chắc', 'chắc 100 %', '100 % chắc'];
const wordRe = (t) => foldForMatch(t).split(/[ -]/).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\s-]+');
const overclaimRe = new RegExp(`(?<![\\p{L}\\p{N}])(?:${OVERCLAIM_WORDS.map(wordRe).join('|')})s?(?![\\p{L}\\p{N}])`, 'u');
// Hai lượt (không chạy đua vá từng kiểu lách):
//  A) theo ranh giới từ trên văn bản đã chuẩn hoá; trước đó ký tự vô hình (\p{Cf}) và dấu markdown/phân cách (* _ ` ~ / , ; : |)
//     được đổi thành KHOẢNG TRẮNG (không xoá) để "chắc**chắn", "chắc/chắn", ZWSP-làm-dấu-cách vẫn thành hai từ.
//  B) lượt "nén": chuẩn hoá rồi bỏ MỌI ký tự không phải chữ/số ("g u a r a n t e e d", "s.u.r.e t.o") và tìm chuỗi nén của các thuật ngữ mạnh.
//     Để giảm dương tính giả: "certain" không được đứng sau "un" hay trước "ty"; "sureto" loại trừ pleasure/assure/ensure/measure...
//     Dương tính giả còn lại (vd "ascertain", "không chắc chắn") được CHẤP NHẬN: viết lại là hướng an toàn.
const COMPACT_RE = new RegExp([
  'chacchan', 'guarantee', '(?<!un)certainly', 'definitely', 'withoutadoubt', 'chac100', '100chac',
  '(?<!un)certain(?!ty)',
  '(?<!plea)(?<!as)(?<!en)(?<!in)(?<!mea)(?<!trea)(?<!pres)(?<!lei)(?<!cen)(?<!expo)(?<!clo)sureto',
].join('|'), 'u');
const SEPARATORS = /[\p{Cf}*_`~/,;:|]/gu;
export function hasOverclaim(text) {
  const raw = String(text ?? '');
  if (overclaimRe.test(foldForMatch(raw.replace(SEPARATORS, ' ')))) return true;
  return COMPACT_RE.test(foldForMatch(raw).replace(/[^\p{L}\p{N}]/gu, ''));
}
/** Trả text nếu sạch, null nếu chứa từ khẳng định tuyệt đối (người gọi dùng rationale của luật thay thế). */
export const sanitizeRationale = (text) => (typeof text === 'string' && text.trim() && !hasOverclaim(text) ? text.trim() : null);

// Domain "gần như đăng ký được": hai nhãn cuối, hoặc ba nhãn với TLD nhiều phần thường gặp. Không dùng public-suffix list đầy đủ.
const MULTI_TLD = new Set(['co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'com.au', 'co.jp', 'or.jp', 'co.kr', 'co.in', 'com.sg', 'com.vn', 'org.vn', 'gov.vn', 'net.vn', 'edu.vn', 'com.br', 'com.cn',
  'com.mx', 'co.nz', 'com.tr', 'com.hk', 'com.tw', 'com.ph', 'com.my', 'co.id']);
export function registrableDomain(host) {
  const h0 = String(host ?? '').toLowerCase();
  if (h0.includes(':') || /^\d{1,3}(\.\d{1,3}){3}$/.test(h0)) return h0; // IPv6 ([..]) / IPv4: giữ nguyên
  const labels = h0.replace(/\.$/, '').split('.').filter(Boolean);
  if (labels.length <= 2) return labels.join('.');
  const last2 = labels.slice(-2).join('.');
  return MULTI_TLD.has(last2) ? labels.slice(-3).join('.') : last2;
}

export function domainOf(doc) {
  try { return registrableDomain(new URL(doc.canonicalUrl || doc.url).hostname); } catch { return ''; }
}
// Nguồn độc lập = domain của bài (HN trỏ tới bài gốc nên domain là nhà xuất bản thật); thiếu thì dùng publisher.
export const publisherKey = (d) => domainOf(d) || String(d.publisher ?? '').trim().toLowerCase();
export const docTime = (d) => { const t = Date.parse(d.publishedAt ?? d.retrievedAt ?? ''); return Number.isFinite(t) ? t : null; };

export function sourceCounts(docs, nowMs) {
  const within = (days) => new Set(docs.filter((d) => { const t = docTime(d); return t !== null && t <= nowMs && t >= nowMs - days * DAY; }).map(publisherKey).filter(Boolean)).size;
  return { n7: within(7), n30: within(30) };
}

const GROWTH_KEYS = ['stars', 'points'];
const sumKeys = (m) => GROWTH_KEYS.reduce((a, k) => a + (Number.isFinite(m?.[k]) ? m[k] : 0), 0);

/**
 * Tăng trưởng sao/điểm so với snapshot trước: chỉ tính trên tài liệu có CẢ snapshot trước và chỉ số hiện tại.
 * prevByDoc: Map documentId -> metrics trước. Trả null nếu không có gì để so (không bịa).
 */
export function metricGrowth(docs, prevByDoc) {
  let prev = 0; let cur = 0; let n = 0;
  for (const d of docs) {
    const p = prevByDoc.get(d.id);
    if (!p || !d.metrics) continue;
    if (!GROWTH_KEYS.some((k) => Number.isFinite(p[k]) && Number.isFinite(d.metrics[k]))) continue;
    prev += sumKeys(p); cur += sumKeys(d.metrics); n++;
  }
  if (!n) return null;
  return { prev, cur, docs: n, rel: (cur - prev) / Math.max(prev, 1) };
}

// Momentum 0-100. Phần nguồn (0-60): 15/nguồn độc lập trong 7 ngày + 5/nguồn thêm trong 30 ngày.
// Phần tăng trưởng (0-40): 200 x tăng tương đối sao+điểm, kẹp [0,40]. Chưa có snapshot trước -> không có phần này:
// Momentum chỉ dựa trên nguồn, quy về thang 100 (và confidence bị giới hạn ở medium, ghi trong rationale).
export function momentumFromData(docs, nowMs, growth) {
  const { n7, n30 } = sourceCounts(docs, nowMs);
  const sourcePart = Math.min(60, n7 * 15 + Math.max(0, n30 - n7) * 5);
  let value; let text;
  if (growth) {
    const gp = clamp(growth.rel * 200, 0, 40);
    value = Math.round(sourcePart + gp);
    text = `Momentum ${value}: ${n7} nguồn độc lập trong 7 ngày, ${n30} trong 30 ngày; sao/điểm ${growth.prev} -> ${growth.cur} (${growth.rel >= 0 ? '+' : ''}${Math.round(growth.rel * 100)}%) so với snapshot trước.`;
  } else {
    value = Math.round((sourcePart / 60) * 100);
    text = `Momentum ${value}: ${n7} nguồn độc lập trong 7 ngày, ${n30} trong 30 ngày; chưa có snapshot trước nên chưa tính được tăng trưởng sao/điểm (độ tin cậy giới hạn).`;
  }
  return { value, n7, n30, growthData: growth, rationale: text };
}

const TIER_W = { 1: 3, 2: 2, 3: 1 };
// Credibility 0-100: trung bình có trọng số theo tier (1:3, 2:2, 3:1) của reliabilityScore, mỗi nguồn tính một lần.
export function credibilityFromData(docs, repos) {
  const seen = new Map();
  for (const d of docs) {
    if (seen.has(d.sourceId)) continue;
    const s = repos.sources.get(d.sourceId);
    if (!s) continue;
    seen.set(d.sourceId, { w: TIER_W[s.tier] ?? 1, r: reliabilityScore(s, repos.runs.list(`collect:${s.id}`)), tier: s.tier, demo: s.demo === true });
  }
  if (!seen.size) return { value: 0, sources: 0, tier1: 0, rationale: 'Credibility 0: không có nguồn đã biết cho các tài liệu của chủ đề.' };
  const vs = [...seen.values()];
  const value = Math.round(vs.reduce((a, x) => a + x.w * x.r, 0) / vs.reduce((a, x) => a + x.w, 0));
  const tier1 = vs.filter((x) => x.tier === 1).length;
  const demoNote = docs.some((d) => d.demo === true) ? ' Có tài liệu DEMO (nội dung giữ chỗ).' : '';
  return { value, sources: vs.length, tier1, rationale: `Credibility ${value}: trung bình reliabilityScore của ${vs.length} nguồn (${tier1} nguồn tier 1), trọng số theo tier.${demoNote}` };
}

// ---- Luật offline cho Growth / Business / Viral / Differentiation. facts = đầu vào thuần (JSON được). ----
const BUSINESS_BASE = { 'ai-business': 55, 'agent-economy': 50, 'ai-wallet': 45, 'ai-agents': 40, 'ai-seo-geo': 40, 'ai-ecosystem': 30 };
const EVIDENCE_KINDS = ['verified_fact', 'company_announcement', 'independent_research', 'opinion'];
const STRONG_B2A_KINDS = ['company_announcement', 'independent_research'];
const logNorm = (x, ref) => clamp((100 * Math.log10(1 + Math.max(0, x))) / Math.log10(1 + ref));

export function ruleSuggest(facts) {
  const now = Date.parse(facts.now);
  const docs = facts.docs ?? []; const claims = facts.claims ?? [];
  const ts = (d) => { const t = Date.parse(d.publishedAt ?? ''); return Number.isFinite(t) ? t : null; };
  const ids = (xs, n = 5) => xs.slice(0, n).map((d) => d.documentId);
  const out = {};

  // growth: xu hướng số bài/tuần (7 ngày gần nhất so với 23 ngày trước đó quy về tuần).
  const last7 = docs.filter((d) => { const t = ts(d); return t !== null && t <= now && t >= now - 7 * DAY; });
  const prior = docs.filter((d) => { const t = ts(d); return t !== null && t < now - 7 * DAY && t >= now - 30 * DAY; });
  if (!last7.length && !prior.length) {
    out.growth = { score: 30, rationale: 'Growth 30: chưa có tài liệu có ngày đăng trong 30 ngày qua nên chưa đánh giá được xu hướng (mức thấp giữ chỗ, độ tin cậy thấp).', evidenceIds: [] };
  } else {
    const weekly = prior.length / (23 / 7);
    const score = Math.round(clamp(40 + 15 * (last7.length - weekly)));
    out.growth = { score, rationale: `Growth ${score}: ${last7.length} bài trong 7 ngày gần nhất so với khoảng ${weekly.toFixed(1)} bài/tuần trước đó (từ ${prior.length} bài trong 23 ngày trước).`, evidenceIds: ids(last7.length ? last7 : prior) };
  }

  // business: nền theo nhóm chủ đề + claim có evidence (mỗi claim +8, tối đa +30).
  const base = BUSINESS_BASE[facts.topic?.category] ?? 30;
  const ev = claims.filter((c) => EVIDENCE_KINDS.includes(c.kind) && c.hasValidEvidence);
  const bScore = Math.round(clamp(base + Math.min(30, ev.length * 8)));
  out.business = {
    score: bScore,
    rationale: `Business ${bScore}: nhóm "${facts.topic?.category ?? 'không rõ'}" (nền ${base}) cộng ${ev.length} claim có evidence hợp lệ; mô hình doanh thu vẫn cần kiểm chứng thêm.`,
    evidenceIds: ev.slice(0, 5).map((c) => c.claimId),
  };

  // viral: chuẩn hoá log điểm HN (tham chiếu 1000) và sao GitHub (tham chiếu 10000), lấy mức cao hơn.
  let maxPoints = 0; let maxStars = 0; const withMetric = [];
  for (const d of docs) {
    const p = d.metrics?.points; const s = d.metrics?.stars;
    if (Number.isFinite(p) || Number.isFinite(s)) withMetric.push(d);
    if (Number.isFinite(p)) maxPoints = Math.max(maxPoints, p);
    if (Number.isFinite(s)) maxStars = Math.max(maxStars, s);
  }
  if (!withMetric.length) {
    out.viral = { score: 20, rationale: 'Viral 20: chưa có dữ liệu điểm Hacker News hay sao GitHub cho chủ đề này nên giữ mức thấp, độ tin cậy thấp.', evidenceIds: [] };
  } else {
    const score = Math.round(Math.max(logNorm(maxPoints, 1000), logNorm(maxStars, 10000)));
    out.viral = { score, rationale: `Viral ${score}: điểm HN cao nhất ${maxPoints}, sao GitHub cao nhất ${maxStars} (chuẩn hoá theo log).`, evidenceIds: ids(withMetric) };
  }

  // differentiation: nghịch đảo mức tập trung theo domain; ít hơn 3 tài liệu thì giới hạn 50.
  const counts = new Map();
  for (const d of docs) { const k = d.domain || d.publisher || ''; if (k) counts.set(k, (counts.get(k) ?? 0) + 1); }
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  if (!total) {
    out.differentiation = { score: 0, rationale: 'Differentiation 0: chưa có tài liệu để so sánh mức đa dạng nguồn.', evidenceIds: [] };
  } else {
    let score = Math.round((100 * counts.size) / total);
    const small = total < 3;
    if (small) score = Math.min(score, 50);
    const topShare = Math.max(...counts.values());
    out.differentiation = { score, rationale: `Differentiation ${score}: ${counts.size} domain khác nhau trên ${total} tài liệu (domain nhiều nhất có ${topShare} bài)${small ? '; mẫu nhỏ nên giới hạn ở 50' : ''}.`, evidenceIds: ids(docs) };
  }
  return out;
}

/** Chủ đề B2A / agent-economy có evidence mạnh hợp lệ (company_announcement / independent_research) thì không bị chặn trần. */
export const hasStrongB2aEvidence = (claims) => claims.some((c) => STRONG_B2A_KINDS.includes(c.kind) && c.hasValidEvidence);

export function applyB2aCap(business, facts, ceiling) {
  if (!facts.b2a || hasStrongB2aEvidence(facts.claims ?? [])) {
    return facts.b2a
      ? { score: business.score, note: 'Chủ đề B2A/agent-economy: có claim công bố công ty hoặc nghiên cứu độc lập kèm evidence nên không áp trần; vẫn xem là giả thuyết cần theo dõi.' }
      : { score: business.score, note: null };
  }
  const note = `Business bị giới hạn tối đa ${ceiling}: B2A/agent-economy hiện là giả thuyết, chưa có công bố công ty hoặc nghiên cứu độc lập kèm evidence hợp lệ.`;
  return { score: Math.min(business.score, ceiling), note: business.score > ceiling ? note : `${note} (điểm đề xuất ${business.score} chưa vượt trần).` };
}
