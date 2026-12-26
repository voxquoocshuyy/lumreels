// API đọc của dashboard. Bảng route {method, pattern, handler}; task sau thêm route qua registerRoutes()/extraRoutes.
// handler({repos, config, knowledgeDir, params, query, body, req}) -> dữ liệu JSON | { status, body }. Ném HttpError cho lỗi.
import { z } from 'zod';
import { readResearchDoc, listResearchDocsDetailed } from '../kb/kb.mjs';
import { reliabilityScore, isCollectible, collectorFor, verifySource, addSource, SourceError, issuesText } from '../collectors/catalog.mjs';
import { runCollector } from '../collectors/base.mjs';
import { WORKFLOWS, runWorkflow } from '../research/index.mjs';
import { COMPONENTS, PLATFORMS } from '../storage/schemas.mjs';
import { scoreTopicDetailed, scoreAll, adjust, effectiveDetail, computeScore, bucketOf } from '../scoring/engine.mjs';
import { generateIdeas, generateScript, NoClaimsError, NotFoundError, ContentError } from '../content/generate.mjs';
import { transition, approveTopic, reviseScript, issuesFor, TransitionError, PatchSchema } from '../content/approval.mjs';
import { exportToLumreels, releaseExportReservation, linkExportedJob, loadLumreels, ExportError } from '../content/export-lumreels.mjs';
import { LlmOutputError, NotSupportedOffline } from '../llm/provider.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { JOBS, runJob } from '../automation/jobs.mjs';
import { parseCron, nextFire, lastRunAt, CronError } from '../automation/schedule.mjs';
import { writeJsonAtomic, withLock } from '../storage/store.mjs';
import { DEFAULT_CONFIG_PATH } from '../config/index.mjs';
import { parseDate } from '../util/dates.mjs';
import { CsvLimitError, MAX_CSV_BYTES } from '../performance/csv.mjs';
import { importMetricsCsv, submitMetric, MetricError } from '../performance/import.mjs';
import { analyze } from '../performance/analyze.mjs';
import { recommend, ADVISORY_NOTE } from '../performance/recommend.mjs';

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const latest = (scores) => scores.reduce((a, s) => (!a || s.computedAt >= a.computedAt ? s : a), null);
const scoreBrief = (s) => (s ? { total: s.total, bucket: s.bucket, confidence: s.confidence, computedAt: s.computedAt } : null);
const allClaims = (repos) => repos.topics.list().flatMap((t) => repos.claims.byTopic(t.id));

const docBrief = (d) => (d
  ? { id: d.id, url: d.url, title: d.title, publisher: d.publisher ?? null, publishedAt: d.publishedAt, retrievedAt: d.retrievedAt, demo: d.demo === true, ...(d.sample === true ? { sample: true } : {}) }
  : null);

function overview({ repos, config }) {
  const topics = repos.topics.list();
  const claims = allClaims(repos);
  const documents = repos.documents.list();
  const sources = repos.sources.list();
  const scripts = repos.scripts.list();
  const topScores = topics
    .map((t) => ({ topicId: t.id, title: t.title, category: t.category, demo: t.demo === true, ...(t.sample === true ? { sample: true } : {}), score: scoreBrief(latest(repos.scores.history(t.id))) }))
    .filter((x) => x.score)
    .sort((a, b) => b.score.total - a.score.total)
    .slice(0, 5);
  const latestRuns = Object.keys(config.schedules ?? {}).map((j) => repos.runs.last(j)).filter(Boolean);
  const demo = [sources, documents, topics, claims, scripts].some((xs) => xs.some((r) => r.demo === true));
  const sample = [documents, topics, claims, scripts].some((xs) => xs.some((r) => r.sample === true));
  return {
    counts: { sources: sources.length, documents: documents.length, topics: topics.length, claims: claims.length, scripts: scripts.length },
    topScores, latestRuns, demo, ...(sample ? { sample: true } : {}),
    corruptLines: repos.corruptLines(),
  };
}

const topicsList = ({ repos }) => repos.topics.list().map((t) => ({
  ...t, latestScore: scoreBrief(latest(repos.scores.history(t.id))), claimCount: repos.claims.byTopic(t.id).length,
}));

function topicDetail({ repos, knowledgeDir, params }) {
  const topic = repos.topics.get(params.id);
  if (!topic) throw new HttpError(404, 'Không tìm thấy chủ đề');
  const claims = repos.claims.byTopic(topic.id).map((c) => ({
    ...c,
    evidence: c.evidence.map((e) => ({ ...e, document: docBrief(repos.documents.get(e.documentId)) })),
  }));
  const scoreHistory = [...repos.scores.history(topic.id)].sort((a, b) => (a.computedAt < b.computedAt ? -1 : 1));
  let researchDoc = null; let researchDocError = null;
  try { researchDoc = readResearchDoc(knowledgeDir, topic.category, topic.slug); } catch (e) { researchDoc = null; researchDocError = `Không đọc được tài liệu nghiên cứu: ${String(e?.message ?? e).slice(0, 200)}`; }
  return { topic, claims, scoreHistory, researchDoc, ...(researchDocError ? { researchDocError } : {}) };
}

function sourcesList({ repos }) {
  const counts = new Map();
  for (const d of repos.documents.list()) counts.set(d.sourceId, (counts.get(d.sourceId) ?? 0) + 1);
  return repos.sources.list().map((s) => ({
    ...s, docCount: counts.get(s.id) ?? 0, collectible: isCollectible(s),
    reliability: reliabilityScore(s, repos.runs.list(`collect:${s.id}`)),
  }));
}

// ---- Quản lý nguồn: ghi dữ liệu. Dựng bằng createSourceRoutes({ http }) để test thay http giả. ----
function parseJsonBody(body) {
  let v;
  try { v = JSON.parse(body || ''); } catch { throw new HttpError(400, 'Body phải là JSON hợp lệ'); }
  if (v === null || typeof v !== 'object' || Array.isArray(v)) throw new HttpError(400, 'Body phải là object JSON');
  return v;
}
const PatchSource = z.strictObject({ enabled: z.boolean().optional(), tier: z.number().int().min(1).max(3).optional(), notes: z.string().max(1000).optional() });
const publicSource = (repos, id) => sourcesList({ repos }).find((s) => s.id === id);

export function createSourceRoutes({ http, now } = {}) {
  const running = new Set();
  const need = (repos, id) => repos.sources.get(id) ?? (() => { throw new HttpError(404, 'Không tìm thấy nguồn'); })();
  return [
    {
      method: 'POST', pattern: '/api/sources',
      async handler({ repos, body }) {
        const input = parseJsonBody(body);
        try { const rec = await addSource(repos, input); return { status: 201, body: publicSource(repos, rec.id) }; } catch (e) {
          if (e instanceof SourceError) throw new HttpError(e.status, e.message);
          throw e;
        }
      },
    },
    {
      method: 'PATCH', pattern: '/api/sources/:id',
      async handler({ repos, params, body }) {
        const src = need(repos, params.id);
        const r = PatchSource.safeParse(parseJsonBody(body));
        if (!r.success) throw new HttpError(400, issuesText(r.error));
        if (Object.keys(r.data).length === 0) throw new HttpError(400, 'Không có trường nào để sửa (enabled, tier, notes)');
        if (r.data.enabled === true && !src.verified) throw new HttpError(409, 'Nguồn chưa xác minh: chạy Verify trước khi bật');
        await repos.sources.upsert({ ...src, ...r.data });
        return publicSource(repos, src.id);
      },
    },
    {
      method: 'POST', pattern: '/api/sources/:id/run',
      async handler({ repos, config, params }) {
        const src = need(repos, params.id);
        if (!src.enabled || !src.verified) throw new HttpError(409, 'Nguồn phải được bật và đã xác minh mới chạy được');
        const collector = collectorFor(src, config, http);
        if (!collector) throw new HttpError(409, 'Loại nguồn này không thu thập được');
        if (running.has(src.id)) throw new HttpError(409, 'Nguồn đang chạy');
        running.add(src.id);
        try { return await runCollector(collector, { repos, http, now }); } finally { running.delete(src.id); }
      },
    },
    {
      method: 'POST', pattern: '/api/sources/:id/verify',
      async handler({ repos, config, params }) {
        need(repos, params.id);
        return verifySource(repos, http, params.id, config);
      },
    },
  ];
}

// ---- Research: chạy workflow (cần llm trong ctx), lịch sử chạy. ----
const RunResearch = z.strictObject({ workflow: z.enum(WORKFLOWS), topicId: z.string().min(1).max(200).optional() });
const RUNS_LIMIT = 30;

export function createResearchRoutes({ now } = {}) {
  const running = new Set(); // khoá theo topic (discover dùng khoá riêng)
  return [
    {
      method: 'POST', pattern: '/api/research/run',
      async handler({ repos, config, knowledgeDir, llm, llmWarnings, body }) {
        const r = RunResearch.safeParse(parseJsonBody(body));
        if (!r.success) throw new HttpError(400, issuesText(r.error));
        const { workflow, topicId } = r.data;
        if (workflow !== 'discover') {
          if (!topicId) throw new HttpError(400, 'Thiếu topicId');
          if (!repos.topics.get(topicId)) throw new HttpError(404, 'Không tìm thấy chủ đề');
        }
        const key = workflow === 'discover' ? '*discover*' : topicId;
        if (running.has(key)) throw new HttpError(409, 'Chủ đề đang được nghiên cứu, vui lòng chờ');
        running.add(key);
        try {
          const res = await runWorkflow(workflow, { topicId, repos, llm, config, knowledgeDir, now });
          return { ...res, warnings: llmWarnings ?? [] };
        } finally { running.delete(key); }
      },
    },
    {
      method: 'GET', pattern: '/api/research/runs',
      handler({ repos, query, llm, llmWarnings }) {
        const topicId = query.get('topicId');
        const runs = WORKFLOWS.flatMap((w) => repos.runs.list(`research:${w}`))
          .filter((x) => !topicId || x.stats?.topicId === topicId)
          .sort((a, b) => (a.startedAt < b.startedAt ? 1 : a.startedAt > b.startedAt ? -1 : 0))
          .slice(0, RUNS_LIMIT);
        return { provider: llm?.name ?? null, warnings: llmWarnings ?? [], workflows: WORKFLOWS, runs };
      },
    },
  ];
}

// ---- Scoring / Trend Radar ----
const AdjustBody = z.strictObject({
  component: z.enum(COMPONENTS), value: z.number().min(0).max(100),
  reason: z.string().trim().min(1, 'Lý do chỉnh điểm là bắt buộc').max(500), by: z.string().trim().min(1).max(80).optional(),
});
const ScoreBody = z.strictObject({ topicId: z.string().min(1).max(200).optional() });
const BUCKET_ORDER = ['trending_now', 'emerging', 'long_term', 'unclassified'];

function radar({ repos, config }) {
  const buckets = Object.fromEntries(BUCKET_ORDER.map((b) => [b, []]));
  let unscored = 0; const errors = [];
  for (const t of repos.topics.list()) {
    try {
    const d = effectiveDetail(t.id, repos);
    if (!d) { unscored++; continue; }
    const bucket = bucketOf(d.components, config.scoring.buckets);
    buckets[bucket].push({
      topicId: t.id, title: t.title, category: t.category, components: d.components, ...(t.sample === true ? { sample: true } : {}),
      total: computeScore(d.components, config.scoring.weights), bucket, recordedBucket: d.score.bucket,
      confidence: d.score.confidence, rationale: d.score.rationale, computedAt: d.score.computedAt,
      demo: d.score.demo === true, adjusted: Object.keys(d.adjustments).length > 0,
      adjustments: Object.values(d.adjustments).map((a) => ({ component: a.component, value: a.value, reason: a.reason, actor: a.actor, at: a.at })),
      proposedBy: d.score.proposedBy ?? null, notes: Array.isArray(d.score.notes) ? d.score.notes : [],
      evidence: (d.score.evidenceIds ?? []).map((id) => docBrief(repos.documents.get(id))).filter(Boolean),
    });
    } catch (e) { errors.push({ topicId: t.id, error: String(e?.message ?? e).slice(0, 200) }); } // một chủ đề hỏng không làm hỏng cả radar
  }
  for (const b of BUCKET_ORDER) buckets[b].sort((x, y) => y.total - x.total);
  return { buckets, unscored, errors, scoringVersion: config.scoring.version };
}

export function createScoringRoutes({ now } = {}) {
  let running = false; // một lượt chấm tại một thời điểm
  const need = (repos, id) => repos.topics.get(id) ?? (() => { throw new HttpError(404, 'Không tìm thấy chủ đề'); })();
  return [
    { method: 'GET', pattern: '/api/radar', handler: radar },
    {
      method: 'GET', pattern: '/api/topics/:id/scores',
      handler({ repos, params }) {
        need(repos, params.id);
        const scores = [...repos.scores.history(params.id)].sort((a, b) => (a.computedAt < b.computedAt ? -1 : a.computedAt > b.computedAt ? 1 : 0));
        return { topicId: params.id, scores, adjustments: repos.adjustments.byTopic(params.id) };
      },
    },
    {
      method: 'POST', pattern: '/api/topics/:id/adjust',
      async handler({ repos, config, params, body }) {
        need(repos, params.id);
        const r = AdjustBody.safeParse(parseJsonBody(body));
        if (!r.success) throw new HttpError(400, issuesText(r.error));
        if (!repos.scores.history(params.id).length) throw new HttpError(409, 'Chủ đề chưa có điểm để chỉnh: hãy chấm điểm trước');
        const adjustment = await adjust(params.id, r.data, { repos, now });
        const d = effectiveDetail(params.id, repos);
        return { status: 201, body: { adjustment, effective: { components: d.components, total: computeScore(d.components, config.scoring.weights) } } };
      },
    },
    {
      method: 'POST', pattern: '/api/radar/score',
      async handler({ repos, config, llm, body }) {
        const r = ScoreBody.safeParse(parseJsonBody(body));
        if (!r.success) throw new HttpError(400, issuesText(r.error));
        if (r.data.topicId) need(repos, r.data.topicId);
        if (running) throw new HttpError(409, 'Đang chấm điểm, vui lòng chờ');
        running = true;
        try {
          const brief = (s) => ({ topicId: s.topicId, total: s.total, bucket: s.bucket, confidence: s.confidence, proposedBy: s.proposedBy ?? null, demo: s.demo === true });
          if (r.data.topicId) {
            const d = await scoreTopicDetailed(r.data.topicId, { repos, config, llm, now });
            return { scored: [brief(d.record)], skipped: [], failed: [], llmFallbacks: d.llmFallback ? 1 : 0, warnings: d.warnings };
          }
          const res = await scoreAll({ repos, config, llm, now });
          return { scored: res.scored.map(brief), skipped: res.skipped, failed: res.failed, llmFallbacks: res.llmFallbacks, warnings: res.warnings };
        } finally { running = false; }
      },
    },
  ];
}

// ---- Content: ý tưởng, kịch bản, cổng duyệt ----
// Không có đăng nhập (công cụ cục bộ một người dùng): tên người duyệt là tên TỰ KHAI do người dùng gõ khi bấm Duyệt.
// Endpoint approve luôn tạo actor {type:'human', name: approver}; không nhận actor/type từ body (body strict), nên API
// không thể duyệt "với tư cách" system/llm. Việc duyệt vẫn bị chặn nếu checkScript còn lỗi mức error.
// GIỚI HẠN ĐÃ BIẾT: tên người duyệt chỉ là chuỗi tự khai, không xác thực; chống CSRF chỉ gồm Content-Type JSON + Origin/Sec-Fetch-Site + Host allow-list,
// nên bất kỳ tiến trình cục bộ nào của cùng người dùng đều có thể gọi API (và tự gõ tên). Cổng duyệt chặn nhầm lẫn/tự động hoá,
// không chống kẻ đã chạy được mã trên máy này.
const IdeasBody = z.strictObject({ topicId: z.string().min(1).max(200) });
const ScriptBody = z.strictObject({ ideaId: z.string().min(1).max(200) });
const LOCAL_USER = 'local-user';
const personName = z.string().trim().min(1).max(80);
const PatchBody = z.strictObject({ ...PatchSchema.shape, editor: personName.optional() });
const SubmitBody = z.strictObject({ by: personName.optional() });
const ApproveBody = z.strictObject({ approver: personName });
const TopicApproveBody = z.strictObject({ actor: z.strictObject({ type: z.string(), name: z.string() }) });
const RejectBody = z.strictObject({ reason: z.string().trim().min(1, 'Từ chối cần nêu lý do').max(500), by: personName.optional() });

const TRANSITION_STATUS = { not_found: 404, illegal_transition: 409, conflict: 409, not_editable: 409, gate_refused: 422, invalid_actor: 400, reason_required: 400, invalid_patch: 400, forbidden_actor: 403 };

// Đổi lỗi miền (content/approval) thành HttpError / phản hồi {status, body}; lỗi lạ ném tiếp (server trả 500, không lộ stack).
function contentFail(e) {
  if (e instanceof NotFoundError) return new HttpError(404, e.message);
  if (e instanceof NoClaimsError) return new HttpError(409, e.message);
  if (e instanceof NotSupportedOffline) return new HttpError(501, e.message);
  if (e instanceof LlmOutputError || e instanceof ContentError) return new HttpError(502, e.message);
  return e;
}
function transitionFail(e) {
  if (e instanceof TransitionError) {
    if (e.code === 'audit_failed') return { status: 500, body: { error: e.stateChanged === true ? 'Trạng thái đã đổi nhưng không ghi được nhật ký duyệt; xem log server' : 'Không ghi được nhật ký duyệt nên trạng thái không đổi; xem log server', code: e.code, stateChanged: e.stateChanged === true } };
    const status = TRANSITION_STATUS[e.code];
    if (!status) return e;
    return { status, body: { error: e.message, code: e.code, ...(e.issues ? { issues: e.issues } : {}) } };
  }
  return e;
}
const settle = (v) => { if (v instanceof Error) throw v; return v; };

const claimBrief = (repos, c) => ({
  id: c.id, text: c.text, kind: c.kind, confidence: c.confidence, demo: c.demo === true, ...(c.sample === true ? { sample: true } : {}),
  evidence: c.evidence.map((e) => ({ quote: e.quote, document: docBrief(repos.documents.get(e.documentId)) })),
});
const scriptBrief = (s) => ({
  id: s.id, ideaId: s.ideaId ?? null, topicId: s.topicId, series: s.series ?? null, title: s.title ?? '', status: s.status, demo: s.demo === true, ...(s.sample === true ? { sample: true } : {}),
  approvedBy: s.approvedBy ?? null, approvedAt: s.approvedAt ?? null, parentId: s.parentId ?? null, updatedAt: s.updatedAt ?? s.createdAt ?? null,
});

function scriptDetail(repos, config, s) {
  const topic = repos.topics.get(s.topicId);
  return {
    script: s,
    issues: issuesFor(repos, s, config.bannedWords),
    audit: repos.scriptAudit.byScript(s.id),
    claims: repos.claims.byTopic(s.topicId).map((c) => claimBrief(repos, c)),
    topic: topic ? { id: topic.id, title: topic.title, category: topic.category } : null,
  };
}

export function createContentRoutes({ now } = {}) {
  const running = new Set(); // 'ideas:<topicId>' | 'script:<ideaId>': không sinh trùng cùng lúc
  const guard = async (key, fn) => {
    if (running.has(key)) throw new HttpError(409, 'Đang sinh nội dung, vui lòng chờ');
    running.add(key);
    try { return await fn(); } finally { running.delete(key); }
  };
  const needScript = (repos, id) => repos.scripts.get(id) ?? (() => { throw new HttpError(404, 'Không tìm thấy script'); })();
  const parse = (schema, body) => {
    const r = schema.safeParse(parseJsonBody(body));
    if (!r.success) throw new HttpError(400, issuesText(r.error));
    return r.data;
  };
  const gate = (to, schema, actorOf, extraOf = () => ({})) => async ({ repos, config, params, body }) => {
    const b = parse(schema, body);
    needScript(repos, params.id);
    try {
      const s = await transition(repos, params.id, to, actorOf(b), { bannedWords: config.bannedWords, now, ...extraOf(b) });
      return scriptDetail(repos, config, s);
    } catch (e) { return settle(transitionFail(e)); }
  };
  return [
    {
      method: 'POST', pattern: '/api/ideas',
      async handler({ repos, config, llm, body }) {
        const { topicId } = parse(IdeasBody, body);
        if (!repos.topics.get(topicId)) throw new HttpError(404, 'Không tìm thấy chủ đề');
        try {
          const ideas = await guard(`ideas:${topicId}`, () => generateIdeas(topicId, { repos, llm, bannedWords: config.bannedWords, now }));
          return { status: 201, body: { ideas, provider: llm?.name ?? null } };
        } catch (e) { throw contentFail(e); }
      },
    },
    {
      method: 'GET', pattern: '/api/ideas',
      handler({ repos, query }) {
        const topicId = query.get('topicId');
        return { ideas: repos.ideas.list().filter((i) => !topicId || i.topicId === topicId) };
      },
    },
    {
      method: 'POST', pattern: '/api/scripts',
      async handler({ repos, config, llm, body }) {
        const { ideaId } = parse(ScriptBody, body);
        if (!repos.ideas.get(ideaId)) throw new HttpError(404, 'Không tìm thấy ý tưởng');
        try {
          const script = await guard(`script:${ideaId}`, () => generateScript(ideaId, { repos, llm, bannedWords: config.bannedWords, now }));
          return { status: 201, body: { script, provider: llm?.name ?? null } };
        } catch (e) { throw contentFail(e); }
      },
    },
    {
      method: 'GET', pattern: '/api/scripts',
      handler({ repos }) {
        return { scripts: repos.scripts.list().map(scriptBrief).sort((a, b) => ((a.updatedAt ?? '') < (b.updatedAt ?? '') ? 1 : -1)) };
      },
    },
    {
      method: 'GET', pattern: '/api/scripts/:id',
      handler({ repos, config, params }) { return scriptDetail(repos, config, needScript(repos, params.id)); },
    },
    {
      method: 'PATCH', pattern: '/api/scripts/:id',
      async handler({ repos, config, params, body }) {
        const { editor, ...patch } = parse(PatchBody, body);
        if (!Object.keys(patch).length) throw new HttpError(400, 'Không có trường nào để sửa');
        needScript(repos, params.id);
        try {
          const s = await reviseScript(repos, params.id, patch, { type: 'human', name: editor ?? LOCAL_USER }, { now });
          return { ...scriptDetail(repos, config, s), revision: s.id !== params.id };
        } catch (e) { return settle(transitionFail(e)); }
      },
    },
    {
      method: 'POST', pattern: '/api/topics/:id/approve',
      async handler({ repos, params, body }) {
        const b = parse(TopicApproveBody, body);
        if (!repos.topics.get(params.id)) throw new HttpError(404, 'Không tìm thấy chủ đề');
        try { return await approveTopic(repos, params.id, b.actor, { now }); } catch (e) { return settle(transitionFail(e)); }
      },
    },
    { method: 'POST', pattern: '/api/scripts/:id/submit', handler: gate('pending_approval', SubmitBody, (b) => ({ type: 'human', name: b.by ?? LOCAL_USER })) },
    { method: 'POST', pattern: '/api/scripts/:id/approve', handler: gate('approved', ApproveBody, (b) => ({ type: 'human', name: b.approver })) },
    { method: 'POST', pattern: '/api/scripts/:id/reject', handler: gate('draft', RejectBody, (b) => ({ type: 'human', name: b.by ?? LOCAL_USER }), (b) => ({ reason: b.reason })) },
  ];
}

// ---- Export sang LumReels: tạo MỘT job (manual) thôi, không render, không đăng. lumreels: object {createJob, listTemplates} hoặc hàm async trả object (mặc định loadLumreels). ----
const ExportBody = z.strictObject({ templateId: z.string().min(1).max(40), durationS: z.number().int(), approver: personName, allowDemo: z.boolean().optional() });
const ReleaseBody = z.strictObject({ approver: personName, reason: z.string().trim().min(1, 'Nhả reservation cần nêu lý do').max(500), force: z.boolean().optional() });
const LinkBody = z.strictObject({ approver: personName, jobId: z.string().min(1).max(80), reason: z.string().trim().min(1).max(500).optional(), force: z.boolean().optional() });
const EXPORT_STATUS = {
  ScriptNotFound: 404, NotApproved: 409, AlreadyExported: 409, ExportInProgressOrOrphaned: 409,
  InvalidDuration: 422, InvalidTemplate: 422, InvalidContent: 422, ScriptNotClean: 422, DemoBlocked: 422, InvalidActor: 400, ReasonRequired: 400, NoReservation: 409, ReleaseRefused: 409, LinkMismatch: 409, UnknownJob: 422, JobAlreadyLinked: 409, ExportStillInFlight: 409, ExportFailed: 502, ExportIncomplete: 500, ExportsCorrupt: 500, CorruptJob: 422,
};

async function exportRun(fn) {
  try { return await fn(); } catch (e) {
    if (!(e instanceof ExportError)) throw e;
    return {
      status: EXPORT_STATUS[e.code] ?? 500,
      body: { error: e.message, code: e.code, ...(e.issues ? { issues: e.issues } : {}), ...(e.jobId ? { jobId: e.jobId } : {}), ...(e.reservation ? { reservation: e.reservation } : {}), ...(e.jobsDir ? { jobsDir: e.jobsDir } : {}) },
    };
  }
}

export function createExportRoutes({ lumreels = loadLumreels, now } = {}) {
  const get = async () => (typeof lumreels === 'function' ? lumreels() : lumreels);
  return [
    {
      method: 'GET', pattern: '/api/lumreels/templates',
      async handler() {
        try { return { templates: await (await get()).listTemplates() }; } catch (e) {
          return { templates: [], error: `Không đọc được danh sách mẫu LumReels: ${e.message}` };
        }
      },
    },
    {
      method: 'POST', pattern: '/api/scripts/:id/export',
      async handler({ repos, config, params, body }) {
        const r = ExportBody.safeParse(parseJsonBody(body));
        if (!r.success) throw new HttpError(400, issuesText(r.error));
        let lr;
        try { lr = await get(); } catch (e) { return { status: 502, body: { error: `Không nạp được LumReels: ${e.message}`, code: 'ExportFailed' } }; }
        return exportRun(() => exportToLumreels(params.id, {
          repos, lumreels: lr, templateId: r.data.templateId, durationS: r.data.durationS, allowDemo: r.data.allowDemo === true,
          actor: { type: 'human', name: r.data.approver }, bannedWords: config.bannedWords, now,
        }));
      },
    },
    {
      method: 'POST', pattern: '/api/scripts/:id/export/release',
      async handler({ repos, params, body }) {
        const r = ReleaseBody.safeParse(parseJsonBody(body));
        if (!r.success) throw new HttpError(400, issuesText(r.error));
        let lr = null; try { lr = await get(); } catch { /* chỉ để in đường dẫn jobs */ }
        return exportRun(() => releaseExportReservation(params.id, { repos, actor: { type: 'human', name: r.data.approver }, reason: r.data.reason, jobsDir: lr?.jobsDir, force: r.data.force === true, now }));
      },
    },
    {
      method: 'POST', pattern: '/api/scripts/:id/export/link-job',
      async handler({ repos, config, params, body }) {
        const r = LinkBody.safeParse(parseJsonBody(body));
        if (!r.success) throw new HttpError(400, issuesText(r.error));
        let lr; try { lr = await get(); } catch (e) { return { status: 502, body: { error: `Không nạp được LumReels: ${e.message}`, code: 'ExportFailed' } }; }
        return exportRun(() => linkExportedJob(params.id, { repos, actor: { type: 'human', name: r.data.approver }, jobId: r.data.jobId, readJob: lr.readJob, reason: r.data.reason, force: r.data.force === true, bannedWords: config.bannedWords, now }));
      },
    },
  ];
}

// ---- Performance: bài đã đăng (do NGƯỜI đăng thủ công; không có route đăng bài, URL không bao giờ được fetch), chỉ số, phân tích ----
const DURATIONS = [30, 45, 60];
const ISO_START = /^\d{4}-\d{2}-\d{2}/;
const PubBody = z.strictObject({
  scriptId: z.string().min(1).max(200), platform: z.enum(PLATFORMS),
  url: z.string().trim().min(1).max(2000).optional(), publishedAt: z.string().trim().min(1).max(40),
  durationS: z.union([z.literal(30), z.literal(45), z.literal(60)]).optional(), notes: z.string().trim().max(1000).optional(),
});
const metricVal = z.union([z.number(), z.string().max(40), z.null()]).optional();
const MetricBody = z.strictObject({
  publicationId: z.string().min(1).max(200), platform: z.string().max(40), capturedAt: z.string().max(40),
  views: metricVal, reach: metricVal, avgWatchTimeS: metricVal, retention: metricVal, completionRate: metricVal,
  likes: metricVal, comments: metricVal, shares: metricVal, saves: metricVal, followersGained: metricVal,
});
const ImportBody = z.strictObject({ csv: z.string().min(1).max(MAX_CSV_BYTES) });
const METRIC_STATUS = { invalid: 400, unknown_publication: 404, platform_mismatch: 422, conflict: 409 };
const latestMetric = (ms) => ms.reduce((a, m) => (!a || m.capturedAt >= a.capturedAt ? m : a), null);

export function createPerformanceRoutes({ now = () => new Date().toISOString() } = {}) {
  let chain = Promise.resolve(); // tuần tự hoá kiểm-trùng + ghi publication
  const serial = (fn) => { const r = chain.then(fn, fn); chain = r.catch(() => {}); return r; };
  const parse = (schema, body) => {
    const r = schema.safeParse(parseJsonBody(body));
    if (!r.success) throw new HttpError(400, issuesText(r.error));
    return r.data;
  };
  const scriptBriefOf = (repos, id) => { const s = repos.scripts.get(id); return s ? { id: s.id, title: s.title ?? '', series: s.series ?? null, status: s.status, demo: s.demo === true, ...(s.sample === true ? { sample: true } : {}) } : null; };
  return [
    {
      method: 'GET', pattern: '/api/publications',
      handler({ repos }) {
        const all = repos.metrics.list();
        return {
          publications: repos.publications.list()
            .map((p) => {
              const ms = all.filter((m) => m.publicationId === p.id && m.platform === p.platform);
              return { ...p, demo: p.demo === true, script: scriptBriefOf(repos, p.scriptId), metricCount: ms.length, latestMetric: latestMetric(ms) };
            })
            .sort((a, b) => ((a.publishedAt ?? '') < (b.publishedAt ?? '') ? 1 : -1)),
        };
      },
    },
    {
      method: 'POST', pattern: '/api/publications',
      async handler({ repos, body }) {
        const b = parse(PubBody, body);
        const script = repos.scripts.get(b.scriptId);
        if (!script) throw new HttpError(404, 'Không tìm thấy script');
        if (script.status !== 'exported') throw new HttpError(409, 'Chỉ ghi nhận bài đăng cho script đã xuất (exported)');
        let url;
        if (b.url !== undefined) {
          let u; try { u = new URL(b.url); } catch { throw new HttpError(400, 'url không hợp lệ'); }
          if ((u.protocol !== 'http:' && u.protocol !== 'https:') || u.username || u.password) throw new HttpError(400, 'url chỉ nhận http(s) và không chứa thông tin đăng nhập');
          url = u.href;
        }
        const publishedAt = ISO_START.test(b.publishedAt) ? parseDate(b.publishedAt) : null;
        if (!publishedAt) throw new HttpError(400, 'publishedAt phải là ngày/giờ ISO 8601 hợp lệ');
        const exportedAudit = repos.scriptAudit.byScript(script.id).filter((a) => a.to === 'exported').at(-1);
        const durationS = b.durationS ?? (DURATIONS.includes(exportedAudit?.durationS) ? exportedAudit.durationS : undefined);
        if (!durationS) throw new HttpError(400, 'Thiếu durationS (30|45|60): không suy ra được từ lần xuất');
        return serial(async () => {
          if (repos.publications.list().some((p) => p.scriptId === script.id && p.platform === b.platform && p.publishedAt === publishedAt)) throw new HttpError(409, 'Bài đăng này đã được ghi nhận');
          const rec = await repos.publications.upsert({
            schemaVersion: 1, id: `pub_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`, scriptId: script.id, platform: b.platform,
            ...(url ? { url } : {}), publishedAt, durationS, ...(b.notes ? { notes: b.notes } : {}), demo: script.demo === true, recordedAt: now(),
          });
          return { status: 201, body: rec };
        });
      },
    },
    {
      method: 'GET', pattern: '/api/metrics',
      handler({ repos, query }) {
        const id = query.get('publicationId');
        if (id && !repos.publications.get(id)) throw new HttpError(404, 'Không tìm thấy bài đăng');
        return { metrics: id ? repos.metrics.list({ publicationId: id }) : repos.metrics.list() };
      },
    },
    {
      method: 'POST', pattern: '/api/metrics',
      async handler({ repos, body }) {
        const b = parse(MetricBody, body);
        try {
          const r = await submitMetric(repos, b);
          return { status: r.status === 'added' ? 201 : 200, body: r };
        } catch (e) {
          if (e instanceof MetricError) return { status: METRIC_STATUS[e.code] ?? 400, body: { error: e.message, code: e.code } };
          throw e;
        }
      },
    },
    {
      method: 'POST', pattern: '/api/metrics/import',
      async handler({ repos, body }) {
        const { csv } = parse(ImportBody, body);
        try { return await importMetricsCsv(repos, csv); } catch (e) {
          if (e instanceof CsvLimitError) throw new HttpError(413, e.message);
          throw e;
        }
      },
    },
    {
      method: 'GET', pattern: '/api/analytics',
      handler({ repos, config, query }) {
        const platform = query.get('platform'); const series = query.get('series');
        if (platform && !PLATFORMS.includes(platform)) throw new HttpError(400, `platform phải là một trong ${PLATFORMS.join(', ')}`);
        if (series && series.length > 60) throw new HttpError(400, 'series quá dài');
        const scripts = repos.scripts.list();
        const seriesOf = new Map(scripts.map((s) => [s.id, s.series ?? null]));
        const allPubs = repos.publications.list();
        const pubs = allPubs.filter((p) => (!platform || p.platform === platform) && (!series || seriesOf.get(p.scriptId) === series));
        // Dòng chỉ số của publication bị lọc ra KHÔNG phải orphan: chỉ bỏ chúng; dòng của publication không tồn tại vẫn được giữ để cảnh báo orphan_metrics.
        const known = new Set(allPubs.map((p) => p.id)); const kept = new Set(pubs.map((p) => p.id));
        const metrics = repos.metrics.list().filter((m) => kept.has(m.publicationId) || !known.has(m.publicationId));
        const report = analyze(metrics, pubs, scripts, { minSample: config.minSample, topics: repos.topics.list(), ideas: repos.ideas.list() });
        return { report, recommendations: recommend(report), note: ADVISORY_NOTE, filters: { platform: platform ?? null, series: series ?? null } };
      },
    },
  ];
}

// Chỉ cấu hình không bí mật + boolean hasApiKey.
const settings = ({ config, llm, llmWarnings }) => ({
  provider: config.llm.provider,
  activeProvider: llm?.name ?? null, // provider thực sự đang dùng (có thể khác cấu hình nếu rơi về offline)
  llmWarnings: Array.isArray(llmWarnings) ? llmWarnings.map(String) : [],
  dataDir: config.dataDir,
  timezoneOffsetMinutes: config.timezoneOffsetMinutes ?? 0,
  model: config.llm.model ?? null,
  port: config.port,
  schedules: config.schedules,
  weights: config.scoring.weights,
  scoringVersion: config.scoring.version,
  hasApiKey: config.hasAnthropicKey === true,
  hasGithubToken: config.github?.hasToken === true,
});

export const coreRoutes = [
  { method: 'GET', pattern: '/api/overview', handler: overview },
  { method: 'GET', pattern: '/api/topics', handler: topicsList },
  { method: 'GET', pattern: '/api/topics/:id', handler: topicDetail },
  { method: 'GET', pattern: '/api/library', handler: ({ repos, knowledgeDir }) => {
    const { docs, errors } = listResearchDocsDetailed(knowledgeDir);
    return { docs: docs.map((m) => (repos.topics.get(m.topicId)?.sample === true ? { ...m, sample: true } : m)), errors };
  } },
  { method: 'GET', pattern: '/api/sources', handler: sourcesList },
  { method: 'GET', pattern: '/api/settings', handler: settings },
];

// Ghép route lõi + route bổ sung (task sau).
export const registerRoutes = (extraRoutes = []) => [...coreRoutes, ...extraRoutes];

function compile(pattern) {
  const names = [];
  const re = new RegExp(`^${pattern.replace(/:([A-Za-z]+)/g, (_, n) => { names.push(n); return '([^/]+)'; })}$`);
  return { re, names };
}

// Trả { route, params } | { methodNotAllowed: true } | null.
export function createRouter(routes) {
  const table = routes.map((r) => ({ ...r, ...compile(r.pattern) }));
  return function match(method, pathname) {
    let pathMatched = false;
    for (const r of table) {
      const m = r.re.exec(pathname);
      if (!m) continue;
      pathMatched = true;
      if (r.method !== method) continue;
      const params = {};
      try { r.names.forEach((n, i) => { params[n] = decodeURIComponent(m[i + 1]); }); } catch { return null; }
      return { route: r, params };
    }
    return pathMatched ? { methodNotAllowed: true } : null;
  };
}

// ---- Automation: lịch chạy + chạy job ngay ----
// Chỉ nhận lịch (cron + enabled); không cho đổi cấu hình khác qua API. Ghi trộn vào trendmind.config.json (giữ khoá khác, không ghi khoá bí mật).
const ScheduleItem = z.strictObject({ cron: z.string().trim().min(1).max(100), enabled: z.boolean(), maxRetries: z.number().int().min(0).max(10).optional() });
const SchedulesBody = z.strictObject({ schedules: z.strictObject(Object.fromEntries(JOBS.map((j) => [j, ScheduleItem.optional()]))) });
const RunBody = z.strictObject({ job: z.enum(JOBS) });

const schedulesView = ({ repos, config }) => {
  const now = new Date(); const off = config.timezoneOffsetMinutes ?? 0;
  return {
    timezoneOffsetMinutes: off,
    schedules: Object.fromEntries(JOBS.map((j) => {
      const s = config.schedules[j];
      let next = null; try { next = nextFire(s.cron, now, off)?.toISOString() ?? null; } catch { /* cron đã validate lúc nạp */ }
      return [j, { cron: s.cron, enabled: s.enabled, lastRunAt: lastRunAt(repos, j), nextDue: next }];
    })),
  };
};

const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export function createAutomationRoutes({ http, configPath = DEFAULT_CONFIG_PATH, now = () => new Date(), runner = runJob } = {}) {
  const running = new Set();
  return [
    { method: 'GET', pattern: '/api/settings/schedules', handler: schedulesView },
    {
      method: 'PUT', pattern: '/api/settings/schedules',
      async handler({ repos, config, body }) {
        const r = SchedulesBody.safeParse(parseJsonBody(body));
        if (!r.success) throw new HttpError(400, issuesText(r.error));
        const incoming = Object.entries(r.data.schedules).filter(([, v]) => v !== undefined);
        if (!incoming.length) throw new HttpError(400, 'Không có job nào để lưu');
        const bad = [];
        for (const [j, v] of incoming) { try { parseCron(v.cron); } catch (e) { if (e instanceof CronError) bad.push(`${j}: ${e.message}`); else throw e; } }
        if (bad.length) throw new HttpError(422, `Cron không hợp lệ: ${bad.join('; ')}`);
        await withLock(configPath, async () => { // đọc-sửa-ghi dưới khoá, giữ nguyên các khoá khác của file
          let cur = {};
          try { cur = JSON.parse(fs.readFileSync(configPath, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw new HttpError(500, 'File cấu hình hiện có không đọc được; không ghi đè'); }
          if (cur === null || typeof cur !== 'object' || Array.isArray(cur)) throw new HttpError(500, 'File cấu hình hiện có không phải object JSON; không ghi đè');
          const sch = cur.schedules && typeof cur.schedules === 'object' && !Array.isArray(cur.schedules) ? cur.schedules : {};
          for (const [j, v] of incoming) sch[j] = { ...(isPlain(sch[j]) ? sch[j] : {}), cron: v.cron, enabled: v.enabled, ...(v.maxRetries !== undefined ? { maxRetries: v.maxRetries } : {}) };
          await writeJsonAtomic(configPath, { ...cur, schedules: sch });
        });
        for (const [j, v] of incoming) config.schedules[j] = { ...config.schedules[j], cron: v.cron, enabled: v.enabled, ...(v.maxRetries !== undefined ? { maxRetries: v.maxRetries } : {}) };
        return schedulesView({ repos, config });
      },
    },
    {
      method: 'POST', pattern: '/api/automation/run',
      async handler({ repos, config, llm, knowledgeDir, body }) {
        const r = RunBody.safeParse(parseJsonBody(body));
        if (!r.success) throw new HttpError(400, `job phải là một trong ${JOBS.join(', ')}`);
        const job = r.data.job;
        if (running.has(job)) throw new HttpError(409, 'Job đang chạy, vui lòng chờ');
        running.add(job);
        try {
          const run = await runner(job, { repos, config, http, llm, now: now(), knowledgeDir });
          if (run?.busy) throw new HttpError(409, 'Job đang chạy ở nơi khác (UI/cron), vui lòng chờ');
          return run;
        } finally { running.delete(job); }
      },
    },
    {
      method: 'GET', pattern: '/api/automation/runs',
      handler({ repos, query }) {
        const job = query.get('job');
        if (job && !JOBS.includes(job)) throw new HttpError(400, `job phải là một trong ${JOBS.join(', ')}`);
        const runs = (job ? [job] : JOBS).flatMap((j) => repos.runs.list(j)).sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1)).slice(0, 50);
        return { runs };
      },
    },
  ];
}
