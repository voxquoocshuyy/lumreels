// Chấm tiềm năng lan truyền của kịch bản SO VỚI THỜI ĐIỂM CHẤM. Hàm thuần, không I/O.
// Đây là thước đo để so và sửa kịch bản, KHÔNG phải dự đoán lượt xem.
export const PASS = 65;
/** Sàn riêng (trên 50) để chủ đề nóng không cứu kịch bản nhạt, và ngược lại. */
export const FLOOR = { topic: 25, script: 32 };
export const WEIGHTS = { demand: 25, fresh: 15, gap: 10, hook: 20, retention: 12, interact: 8, fit: 10 };
const H = 3600e3, clamp = (x) => Math.max(0, Math.min(1, x)), r2 = (x) => Math.round(x * 100) / 100;
const words = (s) => String(s ?? '').trim().split(/\s+/).filter(Boolean);
const BANNED = /tốt hơn \d+ lần|gấp \d+ lần (ta|bạn) tưởng|bí mật|gây sốc|chấn động|kinh hoàng|100%|không ai biết|cả thế giới (sốc|sửng sốt)/iu;
const TURN = /khoan đã|nhưng|tuy nhiên|không hẳn|chưa chắc|vậy .*\?/iu;

/** Lượt xem mỗi giờ của một tín hiệu, tính tới lúc nó được đo. */
export function velocity(s) {
  const h = (new Date(s.checkedAt) - new Date(s.publishedAt)) / H;
  return h > 0 && s.views >= 0 ? s.views / Math.max(h, 1) : 0;
}

export function validate(b) {
  const e = [], d = (x) => x && !Number.isNaN(new Date(x).getTime());
  if (!d(b.evaluatedAt)) e.push('thiếu evaluatedAt');
  if (!Array.isArray(b.lines) || !b.lines.length) e.push('thiếu lines (lời kịch bản)');
  if (!Array.isArray(b.signals) || b.signals.length < 3) e.push('cần ít nhất 3 tín hiệu nhu cầu (signals)');
  (b.signals ?? []).forEach((s, i) => {
    if (!/^https?:\/\//.test(s.url ?? '')) e.push(`signals[${i}] thiếu url`);
    if (!d(s.publishedAt) || !d(s.checkedAt)) e.push(`signals[${i}] thiếu publishedAt/checkedAt`);
    if (!(s.views >= 0)) e.push(`signals[${i}] thiếu views`);
    else if (d(s.checkedAt) && d(b.evaluatedAt) && new Date(b.evaluatedAt) - new Date(s.checkedAt) > 48 * H) e.push(`signals[${i}] đo quá 48 giờ trước: đo lại`);
  });
  if (!d(b.latestDevelopment?.at) || !b.latestDevelopment?.url) e.push('thiếu latestDevelopment { at, url }');
  if (!Number.isInteger(b.sameAngle?.count) || !String(b.sameAngle?.how ?? '').trim()) e.push('thiếu sameAngle { count, how }: số video cùng góc, cùng ngôn ngữ và cách tìm');
  for (const k of ['curiosity', 'clarity', 'relatable', 'plain']) { const j = b.judge?.[k]; if (!(j?.score >= 0 && j?.score <= 5) || !String(j?.why ?? '').trim()) e.push(`judge.${k} cần score 0-5 và why`); }
  if (!Array.isArray(b.sources) || !b.sources.some((s) => s.primary)) e.push('cần ít nhất một nguồn gốc (sources[].primary)');
  return e;
}

export function score(b, now = new Date(b.evaluatedAt)) {
  const bad = validate(b); if (bad.length) throw new Error(`thiếu dữ liệu để chấm:\n- ${bad.join('\n- ')}`);
  const p = {}, why = {}, fix = [], all = b.lines.join(' '), n = words(all).length, wps = b.wordsPerSecond ?? 3.2, j = (k) => b.judge[k].score / 5;
  // nhu cầu: trung vị của 3 tín hiệu nhanh nhất, để một video đột biến không kéo cả điểm
  const v = b.signals.map(velocity).sort((x, y) => y - x), mid = v[1];
  p.demand = clamp(Math.log10(1 + mid) / 4); why.demand = `trung vị 3 tín hiệu nhanh nhất ${Math.round(mid)} lượt xem/giờ (nhanh nhất ${Math.round(v[0])})`;
  const age = Math.max(0, (now - new Date(b.latestDevelopment.at)) / H), curve = [[0, 1], [24, 1], [72, 0.8], [168, 0.5], [336, 0.3], [720, 0.1]];
  let f = 0.1; for (let i = 1; i < curve.length; i++) if (age <= curve[i][0]) { const [a, x] = curve[i - 1], [c, y] = curve[i]; f = x + (y - x) * ((age - a) / (c - a || 1)); break; }
  p.fresh = b.evergreen ? Math.max(f, 0.45) : f; why.fresh = `diễn biến mới nhất cách ${Math.round(age)} giờ${b.evergreen ? ', chủ đề dùng lâu dài' : ''}`;
  const c = b.sameAngle.count; p.gap = c === 0 ? 1 : c <= 2 ? 0.7 : c <= 5 ? 0.4 : 0.1; why.gap = `${c} video cùng góc, cùng ngôn ngữ`;
  // hook: 3,5 giây đầu
  const h1 = words(b.lines[0]).length, sec = h1 / wps, mark = [/\d/u, /\?/u, /[A-Z][\p{L}]{2,}|\bAI\b/u, TURN].filter((x) => x.test(`${b.lines[0]} ${b.lines[1] ?? ''}`)).length;
  p.hook = clamp(0.25 * clamp(1 - (sec - 3.5) / 3) + 0.15 * clamp(mark / 2) + 0.4 * j('curiosity') + 0.2 * j('clarity')); why.hook = `câu đầu ${h1} từ, khoảng ${sec.toFixed(1)} giây; tò mò ${b.judge.curiosity.score}/5, rõ ${b.judge.clarity.score}/5`;
  // giữ chân
  let t = 0, turn = null, longest = 0; b.lines.forEach((l, i) => { const k = words(l).length; longest = Math.max(longest, k); if (turn === null && i >= 1 && TURN.test(l)) turn = t / n; t += k; });
  const len = n / wps, fitLen = len >= 25 && len <= 65 ? 1 : len <= 90 ? 0.6 : 0.3;
  p.retention = 0.4 * (turn === null ? 0 : turn <= 0.45 ? 1 : 0.5) + 0.3 * clamp(1 - (longest - 18) / 12) + 0.3 * fitLen; why.retention = `${turn === null ? 'không có bẻ lái' : `bẻ lái ở ${Math.round(turn * 100)}% video`}; câu dài nhất ${longest} từ; khoảng ${Math.round(len)} giây`;
  const end = b.lines.slice(-4).join(' '), ask = /\?/.test(end), low = /một chữ|số của bạn|một hay hai|chọn (một|số)|bình luận số/iu.test(end);
  p.interact = (ask ? 0.6 : 0) + (low ? 0.4 : /bình luận/iu.test(end) ? 0.2 : 0); why.interact = ask ? (low ? 'câu hỏi mở, trả lời được bằng một chữ' : 'có câu hỏi, trả lời chưa đủ dễ') : 'không có câu hỏi ở cuối';
  p.fit = 0.6 * j('relatable') + 0.4 * j('plain'); why.fit = `gần người xem ${b.judge.relatable.score}/5, dễ hiểu ${b.judge.plain.score}/5`;
  const parts = Object.fromEntries(Object.entries(WEIGHTS).map(([k, w]) => [k, { points: r2(p[k] * w), max: w, why: why[k] }])), total = Math.round(Object.values(parts).reduce((a, x) => a + x.points, 0));
  const TIP = { demand: 'tìm góc đang được xem nhiều hơn trong cùng chủ đề', fresh: 'tìm diễn biến mới hơn, hoặc đổi chủ đề', gap: 'đổi góc: kể phần chưa ai kể', hook: 'rút câu đầu xuống dưới 11 từ, đưa điều bất ngờ lên trước', retention: 'thêm bẻ lái trước 45% video, chẻ câu dài', interact: 'kết bằng câu hỏi trả lời được bằng một chữ hoặc một số', fit: 'bỏ thuật ngữ, nối với việc người xem gặp hằng ngày' };
  for (const [k, x] of Object.entries(parts)) if (x.points < x.max * 0.6) fix.push({ part: k, lost: r2(x.max - x.points), tip: TIP[k] });
  const hard = []; const m = BANNED.exec(all); if (m) hard.push(`lời phóng đại: "${m[0]}"`); if (p.hook < 0.5) hard.push('hook dưới một nửa điểm'); if (p.demand < 0.3 && !b.evergreen) hard.push('nhu cầu hiện tại quá thấp');
  const sum = (ks) => r2(ks.reduce((a, k) => a + parts[k].points, 0)), half = { topic: sum(['demand', 'fresh', 'gap']), script: sum(['hook', 'retention', 'interact', 'fit']) };
  if (half.topic < FLOOR.topic && !b.evergreen) hard.push(`chủ đề yếu ở thời điểm này: ${half.topic}/50, cần ${FLOOR.topic}`); if (half.script < FLOOR.script) hard.push(`kịch bản yếu: ${half.script}/50, cần ${FLOOR.script}`);
  fix.sort((a, z) => z.lost - a.lost);
  return { total, pass: total >= PASS && !hard.length, threshold: PASS, half, hard, parts, fix, words: n, seconds: Math.round(len), evaluatedAt: b.evaluatedAt };
}

/** Kết quả chấm còn dùng được không: tin nóng nguội nhanh. */
export function stale(b, now = new Date()) { const h = (now - new Date(b.evaluatedAt)) / H, max = b.evergreen ? 168 : 48; return h > max ? `đã chấm ${Math.round(h)} giờ trước, quá hạn ${max} giờ: đo lại tín hiệu` : h < -1 ? 'evaluatedAt nằm ở tương lai' : null; }
