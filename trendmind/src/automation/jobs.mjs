// Job tự động. Mọi job chỉ đọc/ghi dữ liệu nội bộ, báo cáo Markdown, điểm số, claim/tài liệu nháp và ý tưởng (status 'new').
// Không job nào đổi trạng thái script, không gọi export, không chạm dịch vụ bên ngoài ngoài collector/LLM đã có.
// runJob không bao giờ ném vì lỗi bên trong job: trả JobRun status error/partial kèm errors (đã che URL/khoá).
import crypto from 'node:crypto';
import path from 'node:path';
import { buildCollectors } from '../collectors/catalog.mjs';
import { runCollector } from '../collectors/base.mjs';
import { runWorkflow } from '../research/index.mjs';
import { scoreAll } from '../scoring/engine.mjs';
import { generateIdeas } from '../content/generate.mjs';
import { analyze } from '../performance/analyze.mjs';
import { recommend, ADVISORY_NOTE } from '../performance/recommend.mjs';
import { writeTextAtomic } from '../storage/store.mjs';
import { createOfflineProvider } from '../llm/offline.mjs';
import { redactText } from '../util/url.mjs';
import { log } from '../util/log.mjs';
import { JOB_NAMES, lastFire } from './schedule.mjs';
import { acquireRunLock } from './lock.mjs';
import { safe, assertHeadings } from './md.mjs';

export const JOBS = JOB_NAMES;

export class UnknownJobError extends Error {
  constructor(name) { super(`Job không tồn tại: "${name}". Job hợp lệ: ${JOB_NAMES.join(', ')}`); this.name = 'UnknownJobError'; this.code = 'unknown_job'; this.job = name; }
}

const DAY = 86_400_000;
const SECRET = /\b(sk-[A-Za-z0-9_-]{6,}|gh[pousr]_[A-Za-z0-9_]{6,}|github_pat_[A-Za-z0-9_]{6,})/g;
const clean = (e, max = 300) => redactText(String(e?.message ?? e)).replace(SECRET, '[REDACTED]').slice(0, max);
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const num = (v) => (finite(v) ? String(Math.round(v * 100) / 100) : '—');
const approved = (repos) => repos.topics.list().filter((t) => t.status === 'approved');
const docsOf = (repos, topicId) => repos.documents.list().filter((d) => d.topicIds.includes(topicId));
const sumUsage = (acc, u) => {
  for (const k of ['inTokens', 'outTokens', 'costUsd']) if (finite(u?.[k])) acc[k] = (acc[k] ?? 0) + u[k];
  return acc;
};

// ---- collect-daily ----
async function collectDaily(ctx) {
  const { repos, config, http, nowIso } = ctx;
  const cols = ctx.collectors ?? buildCollectors(repos, config, http); // chỉ enabled + verified + thu thập được (collectors: chỉ để test)
  const errors = []; const per = {};
  let fetched = 0; let added = 0; let failed = 0; let partialSources = 0;
  for (const c of cols) { // tuần tự: tôn trọng rate limit của http/collector
    const r = await runCollector(c, { repos, http, now: nowIso });
    per[c.id] = { fetched: r.fetched, added: r.added, duplicates: r.duplicates, skipped: r.skipped, ...(r.truncated ? { truncated: true } : {}), ...(r.error ? { error: clean(r.error) } : {}) };
    fetched += r.fetched; added += r.added;
    if (r.error) { errors.push(`${c.id}: ${clean(r.error)}`); if (r.status === 'partial') partialSources++; else failed++; }
  }
  // error chỉ khi MỌI nguồn đều thất bại hoàn toàn (không lưu được gì); có lỗi nhưng còn nguồn lưu được/ổn -> partial
  return {
    status: errors.length === 0 ? 'ok' : failed === cols.length ? 'error' : 'partial',
    stats: { sources: cols.length, failed, partialSources, fetched, added, perSource: per, ...(cols.length ? {} : { note: 'no_enabled_sources' }) }, errors,
  };
}

// ---- refresh (chấm lại điểm + snapshot chỉ số tài liệu do scoreAll ghi; không tải lại trang) ----
async function refresh(ctx) {
  const { repos, config, llm, nowIso } = ctx;
  const r = await scoreAll({ repos, config, llm, now: nowIso });
  const errors = [...r.failed.map((f) => `${f.topicId}: ${clean(f.error)}`), ...(r.llmFallbacks > 0 ? [`LLM lỗi ở ${r.llmFallbacks} chủ đề, điểm dùng luật offline`] : []), ...r.warnings.slice(0, 5).map((w) => clean(w))];
  return {
    status: r.failed.length ? (r.scored.length ? 'partial' : 'error') : (r.llmFallbacks > 0 || r.warnings.length ? 'partial' : 'ok'),
    stats: { scored: r.scored.length, skipped: r.skipped.length, failed: r.failed.length, llmFallbacks: r.llmFallbacks, ...(r.warnings.length ? { warnings: r.warnings.slice(0, 10) } : {}), ...(r.scored.length || r.failed.length ? {} : { note: 'no_scorable_topics' }) }, errors,
  };
}

// ---- research-weekly ----
function lastResearchAt(repos, topicId) {
  const rows = repos.runs.list('research:deep').filter((r) => r.stats?.topicId === topicId && r.status !== 'error');
  return rows.length ? rows.at(-1).startedAt : null;
}
async function researchWeekly(ctx) {
  const { repos, config, llm, knowledgeDir, nowIso } = ctx;
  const cap = config.automation?.researchMaxTopicsPerRun ?? 5;
  const candidates = []; let skippedNoNewDocs = 0;
  for (const t of approved(repos)) {
    const docs = docsOf(repos, t.id);
    if (!docs.length) continue;
    const last = lastResearchAt(repos, t.id);
    if (last && !docs.some((d) => Date.parse(d.retrievedAt) > Date.parse(last))) { skippedNoNewDocs++; continue; }
    candidates.push({ topic: t, docs, last });
  }
  candidates.sort((a, b) => (a.last ?? '').localeCompare(b.last ?? '')); // chưa từng chạy / lâu nhất trước
  const chosen = candidates.slice(0, cap);
  const errors = []; const usage = {}; let attempted = 0; let failed = 0; let claims = 0; let rejected = 0; let degraded = 0; const rejectionReasons = {};
  for (const { topic, docs } of chosen) {
    attempted++;
    let bad = false;
    for (const wf of docs.length >= 2 ? ['deep', 'verify'] : ['deep']) {
      const r = await runWorkflow(wf, { topicId: topic.id, repos, llm, config, knowledgeDir, now: nowIso });
      sumUsage(usage, r.usage); claims += r.accepted ?? 0; rejected += r.rejected ?? 0;
      for (const x of r.rejections ?? []) rejectionReasons[x.reason] = (rejectionReasons[x.reason] ?? 0) + 1;
      if (r.status === 'error') { bad = true; errors.push(`${topic.id} ${wf}: ${clean(r.error)}`); }
      else if (r.status === 'partial' || r.persisted === false) { degraded++; errors.push(`${topic.id} ${wf}: ${r.docError ? `không ghi được tài liệu: ${clean(r.docError)}` : r.persisted === false ? 'không ghi được lịch sử chạy' : `${r.rejected} claim bị từ chối`}`); }
    }
    if (bad) failed++;
  }
  return {
    status: failed === 0 ? (degraded > 0 ? 'partial' : 'ok') : failed === attempted ? 'error' : 'partial',
    stats: { candidates: candidates.length, processed: attempted, failed, degraded, skippedNoNewDocs, skippedCap: candidates.length - chosen.length, claimsAdded: claims, claimsRejected: rejected, rejectionReasons, inTokens: usage.inTokens ?? null, outTokens: usage.outTokens ?? null, costUsd: usage.costUsd ?? null },
    errors,
  };
}

// ---- ideas ----
async function ideasJob(ctx) {
  const { repos, config, llm, nowIso } = ctx;
  const cap = config.automation?.researchMaxTopicsPerRun ?? 5;
  const since = Date.parse(nowIso) - 7 * DAY;
  const allIdeas = repos.ideas.list();
  const eligible = approved(repos).filter((t) => repos.claims.byTopic(t.id).length > 0
    && !allIdeas.some((i) => i.topicId === t.id && Date.parse(i.createdAt) > since));
  const chosen = eligible.slice(0, cap);
  const errors = []; let created = 0; let failed = 0;
  for (const t of chosen) {
    try { created += (await generateIdeas(t.id, { repos, llm, bannedWords: config.bannedWords, now: nowIso })).length; } catch (e) { failed++; errors.push(`${t.id}: ${clean(e)}`); }
  }
  return {
    status: failed === 0 ? 'ok' : failed === chosen.length ? 'error' : 'partial',
    stats: { eligible: eligible.length, topics: chosen.length - failed, failed, ideasCreated: created, skippedCap: eligible.length - chosen.length }, errors,
  };
}

// ---- report-daily ----
const dateOf = (iso) => iso.slice(0, 10); // ngày UTC của `now`
const tag = (r) => (r?.demo === true ? ' [DEMO]' : '');

export function buildDailyReport(repos, nowIso, config) {
  const nowMs = Date.parse(nowIso);
  const topics = repos.topics.list(); const docs = repos.documents.list(); const sources = repos.sources.list(); const scripts = repos.scripts.list();
  const topicById = new Map(topics.map((t) => [t.id, t]));
  const anyDemo = [topics, docs, sources, scripts, topics.flatMap((t) => repos.claims.byTopic(t.id))].some((xs) => xs.some((r) => r.demo === true));
  const hasScores = topics.some((t) => repos.scores.history(t.id).length);
  const heads = [];
  const L = [];
  const H = (level, text) => { const line = `${'#'.repeat(level)} ${text}`; heads.push(line); L.push(line); };
  H(1, `Báo cáo hằng ngày ${dateOf(nowIso)}`);
  L.push('', `Tạo lúc ${nowIso} (UTC). Mọi số liệu lấy từ dữ liệu đã lưu trong hệ thống.`, '');
  if (anyDemo) L.push('> Lưu ý: dữ liệu có chứa bản ghi DEMO (giữ chỗ, không phải số liệu thật); các dòng liên quan được gắn nhãn [DEMO].', '');
  if (!topics.length && !docs.length && !sources.length && !scripts.length) {
    L.push('Chưa có dữ liệu: chưa có nguồn, tài liệu, chủ đề hay kịch bản nào. Chạy `npm run tm -- seed` hoặc `npm run tm -- collect` trước.', '');
    const out = L.join('\n'); assertHeadings(out, heads); return out;
  }

  H(2, 'Chủ đề biến động điểm');
  const movers = topics.map((t) => {
    const h = [...repos.scores.history(t.id)].sort((a, b) => a.computedAt.localeCompare(b.computedAt));
    return { t, last: h.at(-1) ?? null, prev: h.length > 1 ? h.at(-2) : null };
  }).filter((x) => x.last);
  const withDelta = movers.filter((x) => x.prev).map((x) => ({ ...x, delta: x.last.total - x.prev.total })).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta)).slice(0, 5);
  if (withDelta.length) {
    for (const x of withDelta) L.push(`- ${safe(x.t.title)}${tag(x.t)}: ${num(x.last.total)} (${x.delta >= 0 ? '+' : ''}${num(x.delta)} so với lần chấm trước, nhóm ${safe(x.last.bucket)})`);
  } else if (hasScores) {
    L.push('Chưa đủ lịch sử điểm (cần ít nhất hai lần chấm) để tính biến động. Điểm cao nhất hiện tại:');
    for (const x of [...movers].sort((a, b) => b.last.total - a.last.total).slice(0, 5)) L.push(`- ${safe(x.t.title)}${tag(x.t)}: ${num(x.last.total)} (nhóm ${safe(x.last.bucket)}, độ tin cậy ${safe(x.last.confidence)})`);
  } else L.push('Chưa có điểm nào: chạy job refresh hoặc `npm run tm -- score`.');
  L.push('');

  H(2, 'Tài liệu mới trong 24 giờ qua');
  const fresh = docs.filter((d) => { const t = Date.parse(d.retrievedAt); return t <= nowMs && t > nowMs - DAY; });
  if (!fresh.length) L.push('Không có tài liệu mới.');
  else {
    const byCat = new Map();
    for (const d of fresh) {
      const cat = topicById.get(d.topicIds[0])?.category ?? 'chưa gắn chủ đề';
      const e = byCat.get(cat) ?? { n: 0, demo: 0 }; e.n++; if (d.demo) e.demo++; byCat.set(cat, e);
    }
    for (const [cat, e] of [...byCat].sort((a, b) => a[0].localeCompare(b[0]))) L.push(`- ${safe(cat)}: ${e.n}${e.demo ? ` (trong đó ${e.demo} DEMO)` : ''}`);
    L.push(`Tổng: ${fresh.length}.`);
  }
  L.push('');

  H(2, 'Sức khoẻ nguồn dữ liệu');
  const enabled = sources.filter((s) => s.enabled);
  const bad = enabled.filter((s) => (s.failCount ?? 0) > 0 || s.lastError);
  L.push(`Nguồn đang bật: ${enabled.length}/${sources.length}.`);
  const corrupt = repos.corruptLines?.() ?? {};
  for (const [n, st] of Object.entries(corrupt)) L.push(`- CẢNH BÁO dữ liệu: ${safe(n)}.jsonl có ${st.corrupt} dòng hỏng${st.truncatedTail ? ' và dòng cuối dang dở' : ''} (bị bỏ qua khi đọc).`);
  for (const j of JOB_NAMES) {
    const bad24 = repos.runs.list(j).filter((r) => r.status === 'error' && Date.parse(r.startedAt) > nowMs - DAY && Date.parse(r.startedAt) <= nowMs);
    if (bad24.length) L.push(`- Job ${safe(j)}: ${bad24.length} lần lỗi trong 24 giờ qua (gần nhất: ${safe(clean(bad24.at(-1).error ?? 'không rõ', 160))}).`);
    const s = config?.schedules?.[j];
    if (s?.enabled) {
      const fire = lastFire(s.cron, new Date(nowMs), config.timezoneOffsetMinutes ?? 0);
      const n = fire ? repos.runs.list(j).filter((r) => r.status === 'error' && Date.parse(r.startedAt) >= fire.getTime()).length : 0;
      if (n >= 1 + (s.maxRetries ?? 3)) L.push(`- Job ${safe(j)}: đã hết hạn mức thử lại (retry_exhausted) cho lần chạy theo lịch gần nhất.`);
    }
  }
  if (!bad.length) L.push('Không có nguồn nào đang ghi nhận lỗi.');
  for (const s of bad) L.push(`- ${safe(s.id)}${tag(s)}: lỗi liên tiếp ${s.failCount ?? 0}${s.lastError ? `, lỗi gần nhất: ${safe(clean(s.lastError, 160))}` : ''}${s.lastOkAt ? `, lần thành công gần nhất ${safe(s.lastOkAt)}` : ''}`);
  L.push('');

  H(2, 'Chủ đề đề xuất chờ duyệt');
  const proposed = topics.filter((t) => t.status === 'proposed');
  if (!proposed.length) L.push('Không có.');
  for (const t of proposed) L.push(`- ${safe(t.title)}${tag(t)} (${safe(t.id)}, ${safe(t.category)})`);
  L.push('');

  H(2, 'Kịch bản chờ duyệt thủ công');
  const pending = scripts.filter((s) => s.status === 'pending_approval');
  L.push(`Số kịch bản pending_approval: ${pending.length}.`);
  for (const s of pending.slice(0, 20)) L.push(`- ${safe(s.id)}${tag(s)}: ${safe(s.title ?? '(không tiêu đề)')}`);
  L.push('', 'Không có tự đăng bài. Mọi kịch bản cần duyệt thủ công.', '');
  const out = L.join('\n');
  assertHeadings(out, heads);
  return out;
}

async function reportDaily(ctx) {
  const file = path.join(ctx.knowledgeDir, 'reports', `${dateOf(ctx.nowIso)}.md`);
  await writeTextAtomic(file, buildDailyReport(ctx.repos, ctx.nowIso, ctx.config));
  return { status: 'ok', stats: { path: file }, errors: [] };
}

// ---- performance-report ----
export function buildPerformanceReport(report, recs, nowIso) {
  const heads = []; const L = [];
  const H = (text) => { const line = text.startsWith('#') ? text : `## ${text}`; heads.push(line); L.push(line); };
  H(`# Báo cáo hiệu suất ${dateOf(nowIso)}`);
  L.push('', `> ${safe(ADVISORY_NOTE, 400)}`, '');
  if (report.demo) L.push('> Dữ liệu chỉ số là DEMO (giữ chỗ), không phải số liệu thật.', '');
  L.push(`Số bài có chỉ số: ${num(report.sampleSize)} (ngưỡng tối thiểu ${num(report.minSample)}).`);
  if (report.warnings.length) L.push(`Cảnh báo: ${report.warnings.map((w) => safe(w)).join(', ')}.`);
  L.push(''); H('Chủ đề');
  const row = (g) => `- ${safe(g.label)}: điểm ${num(g.score)}, lượt xem TB ${num(g.meanViews)}, dựa trên ${num(g.basedOnN)} bài`;
  L.push(...(report.topTopics.length ? report.topTopics.slice(0, 5).map(row) : ['Chưa có.']));
  L.push(''); H('Góc nội dung');
  L.push(...(report.topAngles.length ? report.topAngles.slice(0, 5).map(row) : ['Chưa có.']));
  L.push(''); H('Độ dài');
  L.push(...(report.durationGroups.length ? report.durationGroups.map((g) => `- ${num(g.durationS)} giây: ${num(g.publications)} bài, xem hết TB ${num(g.meanCompletionRate)} (n=${num(g.basedOnN)})`) : ['Chưa có.']));
  L.push(''); H('Khuyến nghị (tham khảo)');
  L.push(...(recs.length ? recs.map((r) => `- ${safe(r.text, 600)} (cỡ mẫu ${num(r.basedOnN)}, mức ${safe(r.strength)}). ${safe(r.caveat, 400)}`) : ['Chưa có khuyến nghị.']), '');
  const out = L.join('\n');
  assertHeadings(out, heads);
  return out;
}

async function performanceReport(ctx) {
  const { repos, config, nowIso, knowledgeDir } = ctx;
  const metrics = repos.metrics.list();
  if (!metrics.length) return { status: 'ok', stats: { note: 'no_data' }, errors: [] };
  const report = analyze(metrics, repos.publications.list(), repos.scripts.list(), { minSample: config.minSample, topics: repos.topics.list(), ideas: repos.ideas.list() });
  const file = path.join(knowledgeDir, 'reports', `performance-${dateOf(nowIso)}.md`);
  await writeTextAtomic(file, buildPerformanceReport(report, recommend(report), nowIso));
  return { status: 'ok', stats: { path: file, sampleSize: report.sampleSize, warnings: report.warnings }, errors: [] };
}

const HANDLERS = {
  'collect-daily': collectDaily, 'report-daily': reportDaily, 'research-weekly': researchWeekly,
  ideas: ideasJob, refresh, 'performance-report': performanceReport,
};

/**
 * runJob(name, {repos, config, http, llm, now, knowledgeDir}) -> JobRun (đã ghi vào runs.jsonl). Job lạ -> UnknownJobError.
 * Khoá theo job `run-<job>.lock` trong dataDir: nếu job đang chạy (UI/cron/tiến trình khác) trả
 * {status:'error', busy:true, errors:['đang chạy ...']} và KHÔNG ghi dòng runs nào (job chưa hề chạy lượt này).
 * persisted=false khi không ghi được dòng runs (lỗi cũng được thêm vào errors).
 */
export async function runJob(name, { repos, config, http, llm, now, knowledgeDir, collectors } = {}) {
  if (!JOB_NAMES.includes(name)) throw new UnknownJobError(name);
  const clock = () => { const v = typeof now === 'function' ? now() : now; const d = v ? new Date(v) : new Date(); return Number.isNaN(d.getTime()) ? new Date() : d; };
  const startedAt = clock().toISOString();
  let release = null;
  if (repos?.dataDir) {
    try { release = await acquireRunLock(path.join(repos.dataDir, `run-${name}.lock`)); } catch (e) {
      return { id: null, job: name, startedAt, finishedAt: startedAt, status: 'error', stats: {}, errors: [`không lấy được khoá chạy: ${clean(e)}`], persisted: false };
    }
    if (!release) return { id: null, job: name, startedAt, finishedAt: startedAt, status: 'error', stats: {}, errors: [`job ${name} đang chạy (khoá run-${name}.lock đang được giữ)`], busy: true, persisted: false };
  }
  try {
    const ctx = {
      repos, config, http, nowIso: startedAt, llm: llm ?? createOfflineProvider(), collectors,
      knowledgeDir: knowledgeDir ?? config?.knowledgeDir,
    };
    let out;
    try { out = await HANDLERS[name](ctx); } catch (e) { out = { status: 'error', stats: {}, errors: [clean(e)] }; }
    const errors = (out.errors ?? []).map((x) => clean(x));
    const run = {
      id: `run_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`, job: name, startedAt, finishedAt: clock().toISOString(),
      status: out.status, stats: out.stats ?? {}, errors, ...(errors.length ? { error: errors.join('; ').slice(0, 400) } : {}),
    };
    try { await repos.runs.append(run); return { ...run, persisted: true }; } catch (e) {
      log('error', 'không ghi được JobRun của job', { job: name, reason: clean(e) });
      return { ...run, status: run.status === 'ok' ? 'partial' : run.status, errors: [...errors, 'không ghi được lịch sử chạy (runs.jsonl)'], persisted: false };
    }
  } finally { await release?.(); }
}
