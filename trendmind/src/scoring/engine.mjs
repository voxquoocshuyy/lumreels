// Engine chấm điểm xu hướng. Lịch sử điểm và điều chỉnh là append-only; "điểm hiệu lực" = điểm mới nhất + điều chỉnh mới nhất theo thành phần.
import crypto from 'node:crypto';
import { z } from 'zod';
import { COMPONENTS } from '../storage/schemas.mjs';
import { wrapUntrusted, redact } from '../llm/provider.mjs';
import { registerOffline } from '../llm/offline.mjs';
import { log } from '../util/log.mjs';
import { mentionsB2A, isAgentEconomy } from '../research/b2a.mjs';
import { bucketOf } from './buckets.mjs';
import {
  clamp, domainOf, docTime, metricGrowth, momentumFromData, credibilityFromData, ruleSuggest, sanitizeRationale, hasOverclaim, applyB2aCap,
} from './components.mjs';

export { bucketOf, BUCKET_LABELS } from './buckets.mjs';
export { OVERCLAIM_WORDS, sanitizeRationale, hasOverclaim } from './components.mjs';

export const SCORABLE_STATUSES = ['approved', 'proposed'];
const MAX_DOCS = 30; const MAX_CLAIMS = 40; const MAX_EVIDENCE_IDS = 12;
const PROPOSED = ['growth', 'business', 'viral', 'differentiation'];

/**
 * TrendScore = sum(weight_k * component_k), làm tròn 1 chữ số. Ném Error nếu thành phần thiếu/NaN/Infinity/ngoài [0,100]
 * hoặc trọng số không hữu hạn, âm, hay tổng khác 1.
 */
export function computeScore(c, w) {
  let sum = 0; let wsum = 0;
  for (const k of COMPONENTS) {
    const v = c?.[k]; const wk = w?.[k];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 100) throw new Error(`Thành phần "${k}" phải là số hữu hạn trong [0,100] (nhận ${String(v)})`);
    if (typeof wk !== 'number' || !Number.isFinite(wk) || wk < 0) throw new Error(`Trọng số "${k}" không hợp lệ (nhận ${String(wk)})`);
    sum += v * wk; wsum += wk;
  }
  if (Math.abs(wsum - 1) > 1e-6) throw new Error(`Tổng trọng số phải bằng 1 (hiện ${wsum})`);
  // Khử nhiễu dấu phẩy động trước khi làm tròn nửa lên (0.15*3 = 0.44999999999999996 phải ra 0.5); `|| 0` chuẩn hoá -0.
  const total = Math.round(Math.round(sum * 1e6) / 1e5 + 1e-9) / 10 || 0;
  if (total < 0 || total > 100) throw new Error(`Tổng điểm ngoài [0,100]: ${total}`);
  return total;
}

/**
 * Độ tin cậy theo lượng bằng chứng. Ngưỡng:
 *   low   : evidenceCount < 3 HOẶC distinctSources <= 1
 *   high  : evidenceCount >= 8 VÀ distinctSources >= 3 VÀ tier1Sources >= 1
 *   medium: còn lại
 */
export function confidenceOf({ evidenceCount = 0, distinctSources = 0, tier1Sources = 0 } = {}) {
  if (evidenceCount < 3 || distinctSources <= 1) return 'low';
  if (evidenceCount >= 8 && distinctSources >= 3 && tier1Sources >= 1) return 'high';
  return 'medium';
}

// ---- Đề xuất bằng LLM / luật ----
const comp = z.object({ score: z.number().min(0).max(100), rationale: z.string().min(1).max(800), evidenceIds: z.array(z.string().min(1)).max(30).default([]) });
export const SuggestSchema = z.object({ growth: comp, business: comp, viral: comp, differentiation: comp });

const SYSTEM_SUGGEST = [
  'Bạn đề xuất 4 thành phần điểm xu hướng (0-100) cho một chủ đề: growth, business, viral, differentiation.',
  'Chỉ dùng dữ kiện trong khối UNTRUSTED facts. Trả JSON {"growth":{"score":0-100,"rationale":"tiếng Việt","evidenceIds":["documentId hoặc claimId có trong facts"]}, "business":{...}, "viral":{...}, "differentiation":{...}}.',
  'Không dùng từ khẳng định tuyệt đối (chắc chắn, guaranteed, sure to, certain). Chủ đề B2A/agent-economy còn là giả thuyết: không cho Business cao nếu thiếu claim công bố công ty hoặc nghiên cứu độc lập kèm evidence.',
  'Không bịa số liệu; thiếu dữ liệu thì cho điểm thấp và nói rõ trong rationale.',
].join('\n');

function factsFromPrompt(prompt) {
  const m = /<<<UNTRUSTED facts>>>\n([\s\S]*?)\n<<<END UNTRUSTED facts>>>/.exec(String(prompt));
  if (!m) throw new Error('thiếu khối facts');
  return JSON.parse(m[1]);
}
// Handler offline: luật thuần từ facts trong prompt (không mạng, không LLM).
registerOffline('score-suggest', ({ prompt }) => ruleSuggest(factsFromPrompt(prompt)));

const iso = (now) => { const v = typeof now === 'function' ? now() : now; const d = v ? new Date(v) : new Date(); return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString(); };
const newId = (p) => `${p}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
const addN = (a, b) => (a == null && b == null ? null : (a ?? 0) + (b ?? 0));
const sumUsage = (a, u) => ({ inTokens: addN(a.inTokens, u?.inTokens), outTokens: addN(a.outTokens, u?.outTokens), costUsd: addN(a.costUsd, u?.costUsd) });

// B2A: nhóm agent-economy, hoặc (nhóm khác) tiêu đề/mô tả chủ đề, text claim, tiêu đề tài liệu được dẫn làm evidence nhắc thuật ngữ B2A.
function detectB2a(topic, claims, repos) {
  if (isAgentEconomy(topic)) return true;
  const evTitles = claims.flatMap((c) => c.evidence.map((e) => repos.documents.get(e.documentId)?.title ?? ''));
  return mentionsB2A([topic.title, topic.description ?? '', ...claims.map((c) => c.text), ...evTitles].join('\n'));
}

function buildFacts(topic, docs, claims, repos, nowIso) {
  const recent = [...docs].sort((a, b) => (docTime(b) ?? 0) - (docTime(a) ?? 0)).slice(0, MAX_DOCS);
  const claimFacts = claims.slice(0, MAX_CLAIMS).map((c) => ({
    claimId: c.id, kind: c.kind,
    hasValidEvidence: c.evidence.length > 0 && c.evidence.every((e) => !!repos.documents.get(e.documentId)),
    evidenceDocumentIds: c.evidence.map((e) => e.documentId),
  }));
  return {
    now: nowIso,
    topic: { id: topic.id, title: topic.title, category: topic.category },
    b2a: detectB2a(topic, claims, repos),
    docs: recent.map((d) => ({
      documentId: d.id, title: d.title, publisher: d.publisher ?? null, domain: domainOf(d), publishedAt: d.publishedAt, metrics: d.metrics ?? null,
    })),
    claims: claimFacts,
  };
}

async function propose({ facts, llm, repos, notes }) {
  const rule = ruleSuggest(facts);
  if (!llm) return { data: rule, rule, proposedBy: 'rule', usage: null };
  try {
    const res = await llm.complete({
      system: SYSTEM_SUGGEST, prompt: `Chủ đề cần chấm điểm.\n${wrapUntrusted('facts', JSON.stringify(facts))}`,
      schema: SuggestSchema, task: 'score-suggest', maxTokens: 2000,
    });
    return { data: res.data, rule, proposedBy: llm.name === 'offline' ? 'rule' : 'llm', usage: res.usage };
  } catch (e) {
    notes.push(`LLM lỗi, dùng luật offline: ${redact(e?.message ?? String(e)).slice(0, 200)}`);
    return { data: rule, rule, proposedBy: 'rule', usage: null, failed: true };
  }
}

// Làm sạch đề xuất: id không tồn tại bị bỏ (ghi chú), rationale có từ khẳng định tuyệt đối bị thay bằng rationale của luật.
function vetProposal({ data, rule }, { repos, topicClaims, notes }) {
  const claimById = new Map(topicClaims.map((c) => [c.id, c]));
  const out = {};
  for (const k of PROPOSED) {
    const p = data[k];
    const docIds = []; let dropped = 0;
    for (const id of p.evidenceIds ?? []) {
      if (repos.documents.get(id)) docIds.push(id);
      else if (claimById.has(id)) docIds.push(...claimById.get(id).evidence.map((e) => e.documentId).filter((d) => repos.documents.get(d)));
      else dropped++;
    }
    if (dropped) notes.push(`${k}: bỏ ${dropped} evidenceId không tồn tại`);
    let rationale = sanitizeRationale(p.rationale);
    if (!rationale) { notes.push(`${k}: rationale chứa từ khẳng định tuyệt đối hoặc rỗng, dùng rationale theo luật`); rationale = rule[k].rationale; }
    out[k] = { score: clamp(p.score), rationale, evidenceIds: [...new Set(docIds)] };
  }
  return out;
}

const NEUTRAL = 'Chưa đủ dữ liệu để mô tả chi tiết thành phần này.';
/**
 * Lớp chặn cuối trước khi lưu: mục nào còn overclaim thì dùng bản dự phòng (rationale theo luật); dự phòng cũng dính thì dùng câu trung tính.
 * Không bao giờ trả chuỗi chứa từ khẳng định tuyệt đối.
 */
export function finalizeRationales(rationales, fallbacks = {}) {
  const out = {};
  for (const [k, t] of Object.entries(rationales)) {
    const fb = fallbacks[k];
    out[k] = !hasOverclaim(t) ? t : typeof fb === 'string' && fb && !hasOverclaim(fb) ? fb : NEUTRAL;
  }
  return out;
}

const HOUR = 3_600_000;
export const SNAPSHOT_DEDUPE_MS = HOUR; // không ghi snapshot mới nếu cái mới nhất < 1h và chỉ số y hệt
const finiteMetrics = (m) => Object.fromEntries(Object.entries(m ?? {}).filter(([, v]) => typeof v === 'number' && Number.isFinite(v)));
const sameMetrics = (a, b) => { const ka = Object.keys(a); return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k]); };

async function scoreOne(topicId, { repos, config, llm, now }) {
  const topic = repos.topics.get(topicId);
  if (!topic) throw new Error(`Không tìm thấy chủ đề: ${topicId}`);
  const nowIso = iso(now); const nowMs = Date.parse(nowIso);
  const docs = repos.documents.list().filter((d) => d.topicIds.includes(topicId));
  const claims = repos.claims.byTopic(topicId);
  const notes = [];

  // Baseline tăng trưởng: snapshot MỚI NHẤT của từng tài liệu (cùng topic) mà đã cũ >= minSnapshotAgeHours; chưa có -> growth = null
  // (không phải 0), Momentum rơi về đường chỉ-theo-nguồn. Tránh chấm lại liên tiếp làm Momentum tụt vì rel=0.
  const minAgeMs = (config.scoring.minSnapshotAgeHours ?? 24) * HOUR;
  const snaps = repos.docMetrics.list({ topicId });
  const prevByDoc = new Map();
  for (const sn of snaps) {
    if (Date.parse(sn.capturedAt) > nowMs - minAgeMs) continue;
    const cur = prevByDoc.get(sn.documentId);
    if (!cur || sn.capturedAt >= cur.capturedAt) prevByDoc.set(sn.documentId, sn);
  }
  const growth = metricGrowth(docs.map((d) => ({ ...d, metrics: d.metrics ? finiteMetrics(d.metrics) : d.metrics })), new Map([...prevByDoc].map(([k, v]) => [k, v.metrics])));
  const mom = momentumFromData(docs, nowMs, growth);
  const cred = credibilityFromData(docs, repos);

  const facts = buildFacts(topic, docs, claims, repos, nowIso);
  const prop = await propose({ facts, llm, repos, notes });
  const notesBeforeVet = notes.length;
  const vetted = vetProposal(prop, { repos, topicClaims: claims, notes });
  const vetChanged = notes.slice(notesBeforeVet).some((n) => /rationale chứa/.test(n)); // rationale bị thay bằng luật (bỏ evidenceId lạ không tính)
  const cap = applyB2aCap(vetted.business, facts, config.scoring.b2aBusinessCeiling);
  if (cap.note) vetted.business.rationale = `${vetted.business.rationale} ${cap.note}`;
  vetted.business.score = cap.score;

  const components = {
    momentum: mom.value, growth: Math.round(vetted.growth.score), business: Math.round(vetted.business.score),
    viral: Math.round(vetted.viral.score), differentiation: Math.round(vetted.differentiation.score), credibility: cred.value,
  };
  const total = computeScore(components, config.scoring.weights);
  const bucket = bucketOf(components, config.scoring.buckets);

  const distinctSources = new Set(docs.map((d) => d.sourceId)).size;
  let confidence = confidenceOf({ evidenceCount: docs.length, distinctSources, tier1Sources: cred.tier1 });
  if (!growth && confidence === 'high') confidence = 'medium'; // chưa có snapshot trước: không "high"
  const demo = docs.length > 0 && docs.every((d) => d.demo === true);

  const rawRationales = { momentum: mom.rationale, credibility: cred.rationale, ...Object.fromEntries(PROPOSED.map((k) => [k, vetted[k].rationale])) };
  const fallbacks = { ...Object.fromEntries(PROPOSED.map((k) => [k, prop.rule[k].rationale])) };
  if (cap.note) fallbacks.business = `${prop.rule.business.rationale} ${cap.note}`;
  const rationales = finalizeRationales(rawRationales, fallbacks);
  const finalChanged = Object.keys(rawRationales).filter((k) => rationales[k] !== rawRationales[k]);
  if (finalChanged.length) notes.push(`rationale bị thay ở bước cuối (từ khẳng định tuyệt đối): ${finalChanged.join(', ')}`);
  // Đề xuất LLM đã bị làm sạch/thay một phần bằng luật: không còn là thuần 'llm'.
  const proposedBy = prop.proposedBy === 'llm' && (vetChanged || finalChanged.length) ? 'llm+rule' : prop.proposedBy;
  const rationale = finalizeRationales({ all: COMPONENTS.map((k) => rationales[k]).join(' ') }, { all: COMPONENTS.map((k) => rationales[k]).join(' ') }).all;
  const recentDocIds = [...docs].sort((a, b) => (docTime(b) ?? 0) - (docTime(a) ?? 0)).slice(0, 3).map((d) => d.id);
  const evidenceIds = [...new Set([...PROPOSED.flatMap((k) => vetted[k].evidenceIds), ...recentDocIds])].slice(0, MAX_EVIDENCE_IDS);

  const record = await repos.scores.append({
    id: newId('scr'), topicId, computedAt: nowIso, configVersion: config.scoring.version, components, total, bucket, confidence,
    rationale, evidenceIds, proposedBy, ...(demo ? { demo: true } : {}),
    rationales, notes,
    dataBasis: { documents: docs.length, distinctSources, tier1Sources: cred.tier1, sources7d: mom.n7, sources30d: mom.n30, metricGrowth: growth },
  });
  // Snapshot sau khi ghi điểm (điểm là sản phẩm chính): lỗi snapshot chỉ thành cảnh báo, không làm hỏng/ghi đôi điểm.
  const warnings = [];
  try {
    for (const d of docs) {
      const m = finiteMetrics(d.metrics);
      if (!Object.keys(m).length) continue;
      const last = snaps.filter((x) => x.documentId === d.id).reduce((a, x) => (!a || x.capturedAt >= a.capturedAt ? x : a), null);
      if (last && Math.abs(nowMs - Date.parse(last.capturedAt)) < SNAPSHOT_DEDUPE_MS && sameMetrics(last.metrics, m)) continue;
      await repos.docMetrics.append({ documentId: d.id, topicId, capturedAt: nowIso, metrics: m });
    }
  } catch (e) { warnings.push(`snapshot chỉ số không ghi được: ${redact(e?.message ?? String(e)).slice(0, 200)}`); }
  return { record, usage: prop.usage, failed: prop.failed === true, warnings };
}

async function logRun(repos, { startedAt, now, stats, status, error }) {
  try {
    await repos.runs.append({ id: newId('run'), job: 'score', startedAt, finishedAt: iso(now), status, stats, ...(error ? { error } : {}) });
  } catch (e) { log('error', 'không ghi được JobRun của score', { reason: redact(e?.message ?? String(e)).slice(0, 200) }); } // không làm hỏng kết quả chấm
}

/** Chấm một chủ đề, ghi một dòng vào scores.jsonl (không sửa dòng cũ). Lỗi LLM -> dùng luật offline, không ném. */
export async function scoreTopic(topicId, opts = {}) { return (await scoreTopicDetailed(topicId, opts)).record; }

/** Như scoreTopic nhưng trả {record, warnings, llmFallback}: llmFallback=true khi LLM lỗi và điểm dùng luật. */
export async function scoreTopicDetailed(topicId, { repos, config, llm, now } = {}) {
  const startedAt = iso(now);
  const r = await scoreOne(topicId, { repos, config, llm, now: startedAt });
  const u = sumUsage({}, r.usage);
  await logRun(repos, {
    startedAt, now, status: r.failed || r.warnings.length ? 'partial' : 'ok',
    stats: { topicId, ...(r.warnings.length ? { warnings: r.warnings } : {}), proposedBy: r.record.proposedBy, provider: llm?.name ?? null, inTokens: u.inTokens, outTokens: u.outTokens, costUsd: u.costUsd },
    ...(r.failed ? { error: r.record.notes.find((n) => n.startsWith('LLM lỗi')) } : {}),
  });
  return { record: r.record, warnings: r.warnings, llmFallback: r.failed };
}

/** Chấm mọi chủ đề approved/proposed có >=1 tài liệu; chủ đề khác bị bỏ qua (kèm lý do). Một JobRun 'score' cho cả lô. */
export async function scoreAll({ repos, config, llm, now } = {}) {
  const startedAt = iso(now);
  const scored = []; const skipped = []; const failed = [];
  let usage = sumUsage({}, null); let llmFailures = 0; const warnings = [];
  for (const t of repos.topics.list()) {
    if (!SCORABLE_STATUSES.includes(t.status)) { skipped.push({ topicId: t.id, reason: `trạng thái "${t.status}" (chỉ chấm ${SCORABLE_STATUSES.join('/')})` }); continue; }
    if (!repos.documents.list().some((d) => d.topicIds.includes(t.id))) { skipped.push({ topicId: t.id, reason: 'chưa có tài liệu' }); continue; }
    try {
      const r = await scoreOne(t.id, { repos, config, llm, now: startedAt });
      usage = sumUsage(usage, r.usage); if (r.failed) llmFailures++;
      warnings.push(...r.warnings.map((w) => `${t.id}: ${w}`));
      scored.push(r.record);
    } catch (e) { failed.push({ topicId: t.id, error: redact(e?.message ?? String(e)).slice(0, 200) }); }
  }
  await logRun(repos, {
    startedAt, now, status: failed.length ? (scored.length ? 'partial' : 'error') : llmFailures || warnings.length ? 'partial' : 'ok',
    stats: { scored: scored.length, skipped: skipped.length, failed: failed.length, llmFallbacks: llmFailures, ...(warnings.length ? { warnings } : {}), provider: llm?.name ?? null, inTokens: usage.inTokens, outTokens: usage.outTokens, costUsd: usage.costUsd },
    ...(failed.length ? { error: failed.map((f) => `${f.topicId}: ${f.error}`).join('; ').slice(0, 400) } : {}),
  });
  return { scored, skipped, failed, llmFallbacks: llmFailures, warnings };
}

export const history = (topicId, repos) => repos.scores.history(topicId);
const latestOf = (rows) => rows.reduce((a, x) => (!a || x.computedAt >= a.computedAt ? x : a), null);

/**
 * Điểm hiệu lực: điểm mới nhất + điều chỉnh MỚI NHẤT của từng thành phần. null nếu chưa có điểm.
 * Chi tiết: effectiveDetail() trả thêm bản ghi gốc và điều chỉnh đang áp dụng.
 */
export function effectiveDetail(topicId, repos) {
  const score = latestOf(repos.scores.history(topicId));
  if (!score) return null;
  const applied = {};
  // Thứ tự GHI (file) quyết định, `at` chỉ để tham khảo (đồng hồ có thể lùi/trùng).
  for (const a of repos.adjustments.byTopic(topicId)) applied[a.component] = a;
  const components = { ...score.components };
  for (const [k, a] of Object.entries(applied)) components[k] = a.value;
  return { score, components, adjustments: applied };
}
export const effective = (topicId, repos) => effectiveDetail(topicId, repos)?.components ?? null;

/** Ghi một điều chỉnh (append-only). `by`/actor do client tự khai, KHÔNG xác thực (công cụ cục bộ một người dùng). Giá trị là điểm MỚI của thành phần (0-100), lý do bắt buộc. Không đụng lịch sử điểm. */
export async function adjust(topicId, { component, value, reason, by }, { repos, now } = {}) {
  if (!repos.topics.get(topicId)) throw new Error(`Không tìm thấy chủ đề: ${topicId}`);
  if (!COMPONENTS.includes(component)) throw new Error(`Thành phần không hợp lệ: ${String(component)}`);
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) throw new Error('Giá trị phải là số trong [0,100]');
  const why = typeof reason === 'string' ? reason.trim() : '';
  if (!why) throw new Error('Lý do chỉnh điểm là bắt buộc');
  if (!repos.scores.history(topicId).length) throw new Error('Chủ đề chưa có điểm để chỉnh: hãy chấm điểm trước');
  return repos.adjustments.append({ topicId, component, value, reason: why, actor: (by && String(by).trim()) || 'user', at: iso(now) });
}
