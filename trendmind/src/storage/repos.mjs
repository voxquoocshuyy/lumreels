// Repo file-backed trong dataDir. Mọi ghi: withLock → đọc lại file → validate zod → ghi → làm mới bộ nhớ/index.
// Đọc (get/list/...) dùng bản trong bộ nhớ, tự nạp lại khi file bị tiến trình khác đổi.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { readJson, writeJsonAtomic, writeTextAtomic, withLock, appendJsonl, appendJsonlMany, readJsonl, readJsonlStats } from './store.mjs';
import { log } from '../util/log.mjs';
import {
  SourceSchema, DocumentSchema, TopicSchema, ClaimSchema, ScoreSchema, AdjustmentSchema,
  ScriptSchema, IdeaSchema, ScriptAuditSchema, SCRIPT_TRANSITIONS, PublicationSchema, MetricSchema, DocMetricSnapshotSchema, JobRunSchema,
} from './schemas.mjs';
import { canonicalUrl } from '../util/url.mjs';
import { contentHash } from '../util/dates.mjs';

const METRIC_FIELDS = ['views', 'reach', 'avgWatchTimeS', 'retention', 'completionRate', 'likes', 'comments', 'shares', 'saves', 'followersGained'];
const newId = (prefix) => `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;

function parse(schema, rec, what) {
  const r = schema.safeParse(rec);
  if (!r.success) {
    const msg = r.error.issues.map((i) => `${i.path.join('.') || '(gốc)'}: ${i.message}`).join('; ');
    throw new Error(`${what} không hợp lệ: ${msg}`);
  }
  return r.data;
}

function signature(file) {
  try { const s = fs.statSync(file, { bigint: true }); return `${s.ino}:${s.size}:${s.mtimeNs}`; } catch { return 'none'; }
}

// Bộ nạp có cache: load() đọc lại khi chữ ký file đổi; reload() ép đọc (dùng dưới khoá).
function cached(file, read, onLoad) {
  let sig = null; let data = null;
  const reload = () => { data = read(file); sig = signature(file); onLoad?.(data); return data; };
  return {
    get() { return sig !== null && sig === signature(file) ? data : reload(); },
    reload,
    // gọi sau khi ghi để bộ nhớ khớp file
    set(next) { data = next; sig = signature(file); onLoad?.(data); },
  };
}

// Bảng "đổi được": mảng JSON, khoá theo id.
function jsonCollection(dir, name, schema, what, keyOf = (r) => r.id) {
  const file = path.join(dir, `${name}.json`);
  const c = cached(file, (f) => readJson(f, []).map((r) => parse(schema, r, `${what} (đọc ${name}.json)`)));
  return {
    file,
    list: () => [...c.get()],
    get: (key) => c.get().find((r) => keyOf(r) === key) ?? null,
    async upsert(rec) {
      const valid = parse(schema, rec, what);
      return withLock(file, async () => {
        const all = [...c.reload()];
        const i = all.findIndex((r) => keyOf(r) === keyOf(valid));
        if (i >= 0) all[i] = valid; else all.push(valid);
        await writeJsonAtomic(file, all);
        c.set(all);
        return valid;
      });
    },
    // Đọc-sửa-ghi nguyên tử dưới khoá: fn(bản hiện tại | null) -> bản mới (đồng bộ; ném lỗi để huỷ). Bản mới phải giữ khoá `key`.
    async update(key, fn) {
      return withLock(file, async () => {
        const all = [...c.reload()];
        const i = all.findIndex((r) => keyOf(r) === key);
        const valid = parse(schema, fn(i >= 0 ? all[i] : null), what);
        if (keyOf(valid) !== key) throw new Error(`${what}: không được đổi khoá khi update`);
        if (i >= 0) all[i] = valid; else all.push(valid);
        await writeJsonAtomic(file, all);
        c.set(all);
        return valid;
      });
    },
  };
}

/** Lỗi máy trạng thái script ở tầng repo; code: not_found | conflict | illegal_transition | status_locked | must_be_draft. */
export class ScriptStateError extends Error {
  constructor(code, message) { super(message); this.name = 'ScriptStateError'; this.code = code; }
}
const APPROVAL_KEYS = ['approvedBy', 'approvedByType', 'approvedAt'];

// Bảng "lịch sử": JSONL chỉ thêm.
function jsonlCollection(dir, name, schema, what, { onLoad, beforeAppend } = {}) {
  const file = path.join(dir, `${name}.jsonl`);
  const c = cached(file, (f) => readJsonl(f), onLoad);
  return {
    file,
    items: () => c.get(),
    reload: () => c.reload(),
    // Thống kê rẻ: số dòng hỏng / dòng cuối dang dở hiện có trên đĩa.
    corruptStats: () => { const { corrupt, truncatedTail } = readJsonlStats(file); return { corrupt, truncatedTail }; },
    // Ghi lại toàn bộ file (dưới khoá, nguyên tử) sau khi fn(all) trả mảng mới; mỗi bản ghi được validate lại.
    async rewrite(fn) {
      return withLock(file, async () => {
        // Không xoá lặng lẽ dòng hỏng/dang dở: sao lưu nguyên bản trước khi ghi lại (chỉ giữ dòng tốt).
        const st = readJsonlStats(file);
        if (st.corrupt > 0 || st.truncatedTail) {
          const backup = `${file}.corrupt-${new Date().toISOString().replace(/[:.]/g, '-')}`;
          fs.copyFileSync(file, backup);
          log('warn', 'rewrite: file có dòng hỏng, đã sao lưu bản gốc trước khi ghi lại', { file: path.basename(file), backup: path.basename(backup), corrupt: st.corrupt, truncatedTail: st.truncatedTail });
        }
        const next = fn(c.reload()).map((r) => parse(schema, r, what));
        await writeTextAtomic(file, next.map((r) => JSON.stringify(r)).join('\n') + (next.length ? '\n' : ''));
        c.set(next);
        return next;
      });
    },
    // Ghi lô dưới MỘT khoá: makeDecide(all) -> decide(valid) trả 'add' hoặc một kết quả khác (bỏ qua bản ghi đó).
    // decide được gọi tuần tự nên thấy cả các bản ghi vừa nhận trong cùng lô. Trả mảng kết quả cùng thứ tự đầu vào.
    async appendBatch(recs, makeDecide) {
      const valid = recs.map((r) => parse(schema, r, what));
      return withLock(file, async () => {
        const all = c.reload();
        const decide = makeDecide(all);
        const accepted = []; const results = [];
        for (const v of valid) {
          const d = decide(v);
          if (d === 'add') { accepted.push(v); results.push({ status: 'added' }); } else results.push(d);
        }
        if (accepted.length) { await appendJsonlMany(file, accepted, { locked: true }); c.set([...all, ...accepted]); }
        return results;
      });
    },
    // validate + beforeAppend(valid, all) có thể trả { skip: result } để bỏ qua; trả về bản ghi đã ghi.
    async append(rec, prep = (r) => r) {
      const valid = parse(schema, prep(rec), what);
      return withLock(file, async () => {
        const all = c.reload();
        const gate = beforeAppend ? beforeAppend(valid, all) : null;
        if (gate?.skip) return gate.skip;
        await appendJsonl(file, valid, { locked: true });
        c.set([...all, valid]);
        return gate?.result ?? valid;
      });
    },
  };
}

export async function createRepos(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });

  const sources = jsonCollection(dataDir, 'sources', SourceSchema, 'Source');
  const topics = jsonCollection(dataDir, 'topics', TopicSchema, 'Topic');
  const scripts = jsonCollection(dataDir, 'scripts', ScriptSchema, 'Script');
  const ideas = jsonCollection(dataDir, 'ideas', IdeaSchema, 'Idea');
  const publications = jsonCollection(dataDir, 'publications', PublicationSchema, 'Publication');

  // documents: index canonicalUrl→id, contentHash→id
  let byUrl = new Map(); let byHash = new Map(); let byId = new Map();
  const documents = jsonlCollection(dataDir, 'documents', DocumentSchema, 'Document', {
    onLoad(all) {
      byUrl = new Map(); byHash = new Map(); byId = new Map();
      for (const d of all) { byUrl.set(d.canonicalUrl, d.id); byHash.set(d.contentHash, d.id); byId.set(d.id, d); }
    },
    beforeAppend(valid) {
      const existing = byUrl.get(valid.canonicalUrl) ?? byHash.get(valid.contentHash);
      return existing ? { skip: { added: false, id: existing } } : { result: { added: true, id: valid.id } };
    },
  });
  const docIdx = () => { documents.items(); return { byUrl, byHash, byId }; };

  let byTopic = new Map();
  const claimsCol = jsonlCollection(dataDir, 'claims', ClaimSchema, 'Claim', {
    onLoad(all) {
      byTopic = new Map();
      for (const c of all) { if (!byTopic.has(c.topicId)) byTopic.set(c.topicId, []); byTopic.get(c.topicId).push(c); }
    },
    beforeAppend(valid) {
      documents.reload(); // bắt tài liệu mới ghi bởi tiến trình khác
      for (const e of valid.evidence) {
        if (!byId.has(e.documentId)) throw new Error(`Claim không hợp lệ: documentId "${e.documentId}" không tồn tại`);
      }
      return null;
    },
  });

  const scoresCol = jsonlCollection(dataDir, 'scores', ScoreSchema, 'Score');
  const adjustmentsCol = jsonlCollection(dataDir, 'adjustments', AdjustmentSchema, 'Adjustment');
  const metricsCol = jsonlCollection(dataDir, 'metrics', MetricSchema, 'Metric');
  const docMetricsCol = jsonlCollection(dataDir, 'doc-metrics', DocMetricSnapshotSchema, 'DocMetricSnapshot');
  const runsCol = jsonlCollection(dataDir, 'runs', JobRunSchema, 'JobRun');
  const scriptAuditCol = jsonlCollection(dataDir, 'script-audit', ScriptAuditSchema, 'ScriptAudit');

  for (const col of [documents, claimsCol, scoresCol, adjustmentsCol, metricsCol, docMetricsCol, runsCol, scriptAuditCol]) col.items();

  // Gắn tài liệu vào chủ đề: links = [[docId, topicId], ...]; MỘT lần ghi có khoá cho cả lô (idempotent).
  // Giữ nguyên mọi trường khác của bản ghi (spread). Trả số tài liệu có thay đổi. Không phụ thuộc `this`.
  async function linkTopics(links) {
    let changed = 0;
    const want = new Map();
    for (const [d, t] of links) { if (!want.has(d)) want.set(d, []); want.get(d).push(t); }
    await documents.rewrite((all) => all.map((d) => {
      const add = (want.get(d.id) ?? []).filter((t) => !d.topicIds.includes(t));
      if (!add.length) return d;
      changed++;
      return { ...d, topicIds: [...d.topicIds, ...new Set(add)] };
    }));
    return changed;
  }

  const jsonlCols = { documents, claims: claimsCol, scores: scoresCol, adjustments: adjustmentsCol, metrics: metricsCol, 'doc-metrics': docMetricsCol, runs: runsCol, 'script-audit': scriptAuditCol };
  return {
    dataDir,
    /** {name: {corrupt, truncatedTail}} chỉ cho file có vấn đề (đọc đĩa, rẻ). */
    corruptLines() {
      const out = {};
      for (const [n, col] of Object.entries(jsonlCols)) { const st = col.corruptStats(); if (st.corrupt > 0 || st.truncatedTail) out[n] = st; }
      return out;
    },
    sources: { list: sources.list, get: sources.get, upsert: sources.upsert },
    topics: { list: topics.list, get: topics.get, upsert: topics.upsert, update: topics.update },
    ideas: { list: ideas.list, get: ideas.get, upsert: ideas.upsert },
    // Script: status KHÔNG đổi được qua upsert/update (chỉ `transition`, đúng bảng SCRIPT_TRANSITIONS, so-sánh-và-đặt dưới khoá).
    scripts: {
      list: scripts.list,
      get: scripts.get,
      // Bản mới phải ở status 'draft' và chưa có dấu duyệt; bản cũ giữ nguyên status + dấu duyệt.
      upsert: (rec) => scripts.update(rec?.id, (cur) => {
        if (!cur) {
          if (rec.status !== 'draft') throw new ScriptStateError('must_be_draft', 'Script mới phải ở status draft (đổi status qua transition)');
          if (APPROVAL_KEYS.some((k) => rec[k] !== undefined)) throw new ScriptStateError('must_be_draft', 'Script mới không được mang dấu duyệt');
          return rec;
        }
        if (rec.status !== cur.status || APPROVAL_KEYS.some((k) => rec[k] !== cur[k])) throw new ScriptStateError('status_locked', 'Không đổi status/dấu duyệt qua upsert: dùng transition()');
        return rec;
      }),
      update: (id, fn) => scripts.update(id, (cur) => {
        if (!cur) throw new ScriptStateError('not_found', `Không tìm thấy script: ${id}`);
        const next = fn(cur);
        if (next.status !== cur.status || APPROVAL_KEYS.some((k) => next[k] !== cur[k])) throw new ScriptStateError('status_locked', 'Không đổi status/dấu duyệt qua update: dùng transition()');
        return next;
      }),
      // CAS: chỉ chạy khi status hiện tại === from và (from,to) nằm trong bảng; patch ghi cùng lúc (vd. dấu duyệt).
      // guard(cur): hàm ĐỒNG BỘ chạy bên trong khoá, trên bản hiện tại (đúng bản sẽ được ghi); ném lỗi để huỷ.
      // Dùng để kiểm nội dung (checkScript) cùng lúc với đổi status, không có khe hở giữa kiểm và ghi.
      transition: (id, from, to, patch = {}, guard = null) => scripts.update(id, (cur) => {
        if (!cur) throw new ScriptStateError('not_found', `Không tìm thấy script: ${id}`);
        if (cur.status !== from) throw new ScriptStateError('conflict', `Script đã đổi trạng thái (hiện ${cur.status}, mong đợi ${from})`);
        if (!(SCRIPT_TRANSITIONS[from] ?? []).includes(to)) throw new ScriptStateError('illegal_transition', `Không được chuyển ${from} -> ${to}`);
        guard?.(cur);
        return { ...cur, ...patch, status: to };
      }),
      // Hoàn tác một transition đã ghi (khi ghi audit thất bại): chỉ chạy nếu bản hiện tại CÒN GIỐNG HỆT bản vừa ghi.
      revert: (id, applied, prev) => scripts.update(id, (cur) => {
        if (!cur) throw new ScriptStateError('not_found', `Không tìm thấy script: ${id}`);
        if (JSON.stringify(cur) !== JSON.stringify(applied)) throw new ScriptStateError('conflict', 'Script đã bị đổi sau transition: không hoàn tác được');
        return prev;
      }),
    },
    scriptAudit: {
      file: scriptAuditCol.file,
      append: (a) => scriptAuditCol.append(a),
      byScript: (scriptId) => scriptAuditCol.items().filter((a) => a.scriptId === scriptId),
    },
    publications: { list: publications.list, get: publications.get, upsert: publications.upsert },
    documents: {
      async add(doc) {
        const d = { ...doc };
        d.canonicalUrl ??= canonicalUrl(d.url);
        d.contentHash ??= contentHash(`${d.title ?? ''}\n${d.excerpt ?? ''}`);
        d.id ??= `doc_${contentHash(d.canonicalUrl).slice(0, 16)}`;
        return documents.append(d);
      },
      get: (id) => docIdx().byId.get(id) ?? null,
      list: () => [...documents.items()],
      // Gắn tài liệu vào chủ đề: links = [[docId, topicId], ...]; MỘT lần ghi có khoá cho cả lô (idempotent).
      // Giữ nguyên mọi trường khác của bản ghi (spread). Trả số tài liệu có thay đổi.
      linkTopics,
      linkTopic: async (docId, topicId) => (await linkTopics([[docId, topicId]])) > 0,
      findByUrl(url) { const id = docIdx().byUrl.get(canonicalUrl(url)); return id ? docIdx().byId.get(id) : null; },
    },
    claims: {
      add: (claim) => claimsCol.append(claim, (c) => ({ ...c, id: c.id ?? newId('clm') })),
      byTopic(topicId) { claimsCol.items(); return [...(byTopic.get(topicId) ?? [])]; },
      // Mọi claim (mọi topic): dùng để kiểm trùng id xuyên topic.
      list: () => [...claimsCol.items()],
    },
    scores: {
      append: (s) => scoresCol.append(s, (r) => ({ ...r, id: r.id ?? newId('scr') })),
      history: (topicId) => scoresCol.items().filter((s) => s.topicId === topicId),
    },
    adjustments: {
      append: (a) => adjustmentsCol.append(a),
      byTopic: (topicId) => adjustmentsCol.items().filter((a) => a.topicId === topicId),
    },
    metrics: {
      append: (m) => metricsCol.append(m),
      list: (filter = {}) => metricsCol.items().filter((m) => Object.entries(filter).every(([k, v]) => m[k] === v)),
      // Lịch sử chỉ thêm: khoá (publicationId, platform, capturedAt). Mỗi bản ghi -> {status:'added'} | {status:'duplicate'}
      // (giá trị y hệt, bỏ qua) | {status:'conflict'} (cùng khoá, khác giá trị; KHÔNG ghi đè).
      appendUnique: (recs) => metricsCol.appendBatch(recs, (all) => {
        const key = (m) => `${m.publicationId}\u0000${m.platform}\u0000${m.capturedAt}`;
        const seen = new Map(all.map((m) => [key(m), m]));
        return (v) => {
          const cur = seen.get(key(v));
          if (!cur) { seen.set(key(v), v); return 'add'; }
          return { status: METRIC_FIELDS.every((f) => (cur[f] ?? null) === (v[f] ?? null)) ? 'duplicate' : 'conflict' };
        };
      }),
    },
    // Snapshot chỉ số tài liệu theo từng lần chấm điểm (append-only).
    docMetrics: {
      append: (m) => docMetricsCol.append(m),
      list: (filter = {}) => docMetricsCol.items().filter((m) => Object.entries(filter).every(([k, v]) => m[k] === v)),
    },
    runs: {
      append: (r) => runsCol.append(r),
      list: (job) => runsCol.items().filter((r) => r.job === job),
      last(job) { const xs = runsCol.items().filter((r) => r.job === job); return xs.length ? xs[xs.length - 1] : null; },
    },
  };
}
