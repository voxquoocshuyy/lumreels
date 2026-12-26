// Xuất script đã duyệt sang LumReels: tạo MỘT job (createJob, mode 'manual'). KHÔNG đăng, KHÔNG render, KHÔNG gọi Claude/API trả phí.
// Đây là file DUY NHẤT của TRENDMIND chạm mã LumReels: loadLumreels() import động generator/jobs.mjs (chỉ CLI/API gọi).
// Hàm lõi exportToLumreels nhận đối tượng lumreels được tiêm ({createJob, listTemplates}) nên test dùng bản giả.
//
// ÁNH XẠ NỘI DUNG (createJob chỉ nhận {templateId, content, durationS, aspect, mode, runAt, audio, model, source}):
//   content   = script30 | script45 | script60 (theo durationS chọn), đã trim; phải khác rỗng và <= 4000 ký tự (giới hạn của createJob).
//   durationS = 30 | 45 | 60;  mode = 'manual' (job dừng ở waiting_agent, chờ agent ngoài nộp cảnh);  source = 'trendmind'.
//   voiceover / caption / hashtags KHÔNG gửi: createJob không có trường tương ứng (không bịa trường). Caption/hashtag vẫn nằm ở script TRENDMIND.
//
// GIAO THỨC CHỐNG TRÙNG (exports.jsonl trong dataDir, chỉ-thêm; trạng thái suy từ các dòng theo reservationId):
//   1. Dưới khoá file: kiểm lại script (status approved, chưa jobId) + không có reservation đang mở -> ghi dòng 'reserved'.
//   2. Gọi createJob NGOÀI khoá (không giữ khoá trong lúc làm việc ngoài).
//      Lỗi -> ghi 'released' (kèm lỗi), status giữ approved, ném ExportFailed. Thử lại được.
//   3. Thành công -> ghi 'job_created' (jobId), rồi CAS approved->exported qua transition() (actor human, audit có jobId/templateId/durationS).
//      Transition lỗi -> KHÔNG nhả reservation, ném ExportIncomplete {jobId}. Crash giữa 2 và 3 cũng để lại reservation mở.
//   4. Xong -> ghi 'completed'.
//   Reservation mở (không có released/completed) = đang chạy hoặc MỒ CÔI: lần export sau ném ExportInProgressOrOrphaned kèm thông tin
//   reservation (jobId nếu có), tuyệt đối không tạo job thứ hai. Người vận hành kiểm tra thư mục job rồi xử lý tay.
import fs from 'node:fs';
import path from 'node:path';
import { withLock, appendJsonl, readJsonlStats } from '../storage/store.mjs';
import { log } from '../util/log.mjs';
import { DEFAULTS } from '../config/index.mjs';
import { foldForMatch } from '../util/fold.mjs';
import { transition, issuesFor } from './approval.mjs';
import { errorsOf } from './check.mjs';
import crypto from 'node:crypto';

export const EXPORT_DURATIONS = [30, 45, 60];
export const MIN_ORPHAN_AGE_MS = 5 * 60 * 1000; // reservation không jobId trẻ hơn mức này coi là có thể còn đang chạy
export const MAX_CONTENT_CHARS = 4000; // = giới hạn createJob
const MACHINE_NAMES = new Set(['system', 'llm', 'ai', 'claude', 'bot']);

/** code: ScriptNotFound | NotApproved | AlreadyExported | InvalidDuration | InvalidTemplate | InvalidContent | InvalidActor | ScriptNotClean | DemoBlocked | ExportInProgressOrOrphaned | ExportFailed | ExportIncomplete | NoReservation | ReleaseRefused | ReasonRequired | UnknownJob | LinkMismatch | JobAlreadyLinked | ExportStillInFlight */
export class ExportError extends Error {
  constructor(code, message, extra = {}) { super(message); this.name = 'ExportError'; this.code = code; Object.assign(this, extra); }
}

const iso = (now) => { const v = typeof now === 'function' ? now() : now; const d = v ? new Date(v) : new Date(); return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString(); };

/** Import động generator/jobs.mjs (LumReels). Trả {createJob, listTemplates, jobsDir}. Chỉ CLI/API gọi. */
let lumreelsCache = null;
export async function loadLumreels() {
  lumreelsCache ??= import('../../../generator/jobs.mjs').then((m) => ({
    createJob: m.createJob,
    listTemplates: () => m.loadCatalog().filter((t) => m.hasGuidance(t.id)).map((t) => ({ id: t.id, name: t.name, blurb: t.blurb, category: t.category })),
    jobsDir: m.JOBS,
    // Đọc job.json (id chặt + readJob của LumReels kiểm path-containment); không có/lỗi -> null.
    readJob: (id) => { if (typeof id !== 'string' || !/^[\w-]{1,80}$/.test(id)) return null; try { const j = m.readJob(id) ?? null; return j === null && fs.existsSync(path.join(m.JOBS, id, 'job.json')) ? { corrupt: true } : j; } catch { return null; } },
  }));
  try { return await lumreelsCache; } catch (e) { lumreelsCache = null; throw e; }
}

export const exportsFile = (repos) => path.join(repos.dataDir, 'exports.jsonl');

/** Reservation đang mở của script (hoặc null): dòng 'reserved' chưa có 'released'/'completed' cùng reservationId. */
// Đọc exports.jsonl; hỏng/dang dở => từ chối (không đoán trạng thái reservation, tránh tạo job thứ hai).
function readExportRows(repos) {
  const st = readJsonlStats(exportsFile(repos));
  if (st.corrupt > 0 || st.truncatedTail) throw new ExportError('ExportsCorrupt', 'exports.jsonl bị hỏng, từ chối export; sửa tay', { corrupt: st.corrupt, truncatedTail: st.truncatedTail });
  return st.records;
}

export function openReservation(repos, scriptId) {
  const rows = readExportRows(repos);
  const byId = new Map();
  for (const r of rows) {
    if (!r.reservationId) continue;
    const cur = byId.get(r.reservationId) ?? {};
    if (r.event === 'reserved') Object.assign(cur, r);
    else if (r.event === 'job_created') cur.jobId = r.jobId;
    else if (r.event === 'released' || r.event === 'completed') cur.closed = r.event;
    byId.set(r.reservationId, cur);
  }
  const open = [...byId.values()].filter((r) => r.scriptId === scriptId && r.event === 'reserved' && !r.closed);
  return open.length ? open.at(-1) : null;
}

function checkActor(actor) {
  const name = typeof actor?.name === 'string' ? actor.name.trim() : '';
  if (!actor || actor.type !== 'human' || !name || name.length > 80 || /\p{Cc}/u.test(name) || MACHINE_NAMES.has(foldForMatch(name))) {
    throw new ExportError('InvalidActor', 'Xuất cần một người thật (actor.type = human, có tên, không phải system/llm/ai/claude/bot)');
  }
  return { type: 'human', name };
}

const alreadyExported = (s) => new ExportError('AlreadyExported', `Script ${s.id} đã được xuất${s.jobId ? ` (job ${s.jobId})` : ''}`, { jobId: s.jobId ?? null });

// Thông tin cho người ĐĂNG THỦ CÔNG (không gửi cho createJob, không tự đăng).
export function manualPostingInfo(script, jobId, lumreels) {
  return {
    ...(lumreels?.jobsDir ? { jobDir: path.join(lumreels.jobsDir, jobId) } : {}),
    caption: script.caption ?? '', hashtags: script.hashtags ?? [], cta: script.cta ?? '', platformVariants: script.platformVariants ?? {},
  };
}

const ORPHAN_HINT = (jobsDir) => `Hãy kiểm tra thư mục jobs của LumReels${jobsDir ? ` (${jobsDir})` : ''} xem có job nào được tạo gần thời điểm reservation hay không.`;
function inProgress(open, jobsDir) {
  return new ExportError('ExportInProgressOrOrphaned',
    `Script ${open.scriptId} đang được xuất hoặc có lần xuất bị bỏ dở (reservation ${open.reservationId}, reservedAt ${open.at}${open.jobId ? `, job ${open.jobId}` : ''}): không tạo job thứ hai. ${ORPHAN_HINT(jobsDir)}`
    + (open.jobId ? ` Nếu job ${open.jobId} tồn tại: hoàn tất bằng "export --link-job ${open.scriptId} --job ${open.jobId} --by <tên>".` : ' Nếu không có job nào: nhả bằng "export --release-orphan <scriptId> --by <tên> --reason <lý do>".'),
    { reservation: open, jobsDir: jobsDir ?? null });
}

const nowMs = (now) => { const v = typeof now === 'function' ? now() : now; const t = v ? new Date(v).getTime() : Date.now(); return Number.isNaN(t) ? Date.now() : t; };
// Reservation CHƯA có jobId mà còn trẻ: export khác có thể đang chạy/vừa crash. Bỏ qua cần force (kèm lý do) và được đánh dấu forced.
function checkAge(open, { now, minAgeMs = MIN_ORPHAN_AGE_MS, force, why }) {
  if (open.jobId) return false;
  const age = nowMs(now) - new Date(open.at).getTime();
  if (age >= minAgeMs && !Number.isNaN(age)) return false;
  if (force !== true) throw new ExportError('ExportStillInFlight', `Reservation ${open.reservationId} (reservedAt ${open.at}) chưa có jobId và mới ${Math.max(0, Math.round(age / 1000))}s tuổi: có thể vẫn đang xuất hoặc vừa crash. Hãy chờ (tối thiểu ${Math.round(minAgeMs / 60000)} phút) hoặc dùng force kèm lý do.`, { reservation: open });
  if (!why) throw new ExportError('ReasonRequired', 'force cần nêu lý do');
  return true;
}

/** Nhả reservation mồ côi CHƯA có jobId (cần người + lý do; trẻ < MIN_ORPHAN_AGE_MS cần force). Có jobId -> ReleaseRefused (dùng linkExportedJob). Ghi audit script. */
export async function releaseExportReservation(scriptId, { repos, actor, reason, jobsDir, now, force = false, minAgeMs } = {}) {
  const who = checkActor(actor);
  const why = typeof reason === 'string' ? reason.trim() : '';
  if (!why) throw new ExportError('ReasonRequired', 'Nhả reservation cần nêu lý do');
  if (!repos.scripts.get(scriptId)) throw new ExportError('ScriptNotFound', `Không tìm thấy script: ${scriptId}`);
  const file = exportsFile(repos);
  return withLock(file, async () => {
    const open = openReservation(repos, scriptId);
    if (!open) throw new ExportError('NoReservation', `Script ${scriptId} không có reservation đang mở`);
    if (open.jobId) {
      throw new ExportError('ReleaseRefused', `Reservation đã ghi job ${open.jobId}: KHÔNG nhả (sẽ lộ job mồ côi). Hãy xác minh jobs/${open.jobId} tồn tại${jobsDir ? ` trong ${jobsDir}` : ''}; nếu có, hoàn tất bằng "export --link-job ${scriptId} --job ${open.jobId} --by <tên>".`, { jobId: open.jobId, reservation: open });
    }
    const forced = checkAge(open, { now, minAgeMs, force, why });
    const at = iso(now);
    const cur = repos.scripts.get(scriptId);
    // Audit script TRƯỚC (lỗi -> chưa nhả gì); dòng from=to vì đây không phải chuyển trạng thái.
    await repos.scriptAudit.append({ scriptId, from: cur.status, to: cur.status, at, actor: who, reason: `Nhả reservation xuất ${open.reservationId}: ${why}`, issuesSnapshot: [], exportRelease: true, forced });
    await appendJsonl(file, { reservationId: open.reservationId, scriptId, at, actor: who, event: 'released', reason: why, orphanRelease: true, forced }, { locked: true });
    return { released: true, reservationId: open.reservationId, forced };
  });
}

const pad3 = (v) => String(v ?? '').padStart(3, '0');

/** Hoàn tất script từ reservation mồ côi bằng job THẬT của TRENDMIND: readJob(jobId) -> job|null (tiêm vào). approved->exported có audit, đóng reservation. */
export async function linkExportedJob(scriptId, { repos, actor, jobId, readJob, reason, force = false, minAgeMs, bannedWords, now } = {}) {
  const who = checkActor(actor);
  const script = repos.scripts.get(scriptId);
  if (!script) throw new ExportError('ScriptNotFound', `Không tìm thấy script: ${scriptId}`);
  if (script.status === 'exported' || script.jobId) throw alreadyExported(script);
  if (script.status !== 'approved') throw new ExportError('NotApproved', `Chỉ liên kết được script đã duyệt (hiện: ${script.status})`);
  const job = typeof jobId === 'string' && /^[\w-]{1,80}$/.test(jobId) ? await readJob?.(jobId) : null;
  if (job?.corrupt === true) throw new ExportError('CorruptJob', `job.json của job ${jobId} tồn tại nhưng không đọc/parse được`);
  if (!job) throw new ExportError('UnknownJob', `Không thấy job LumReels: ${String(jobId)}`);
  if (job.source !== 'trendmind') throw new ExportError('LinkMismatch', `Job ${jobId} không do TRENDMIND tạo (source ${String(job.source)})`);
  const file = exportsFile(repos);
  return withLock(file, async () => {
    // Quét NGAY TRONG khoá exports.jsonl (mọi link/export tuần tự hoá ở đây): script khác đã mang jobId, hoặc reservation của script khác đã ghi job_created cùng jobId.
    const other = repos.scripts.list().find((x) => x.id !== scriptId && x.jobId === jobId)?.id
      ?? readExportRows(repos).find((r) => r.event === 'job_created' && r.jobId === jobId && r.scriptId !== scriptId)?.scriptId;
    if (other) throw new ExportError('JobAlreadyLinked', `Job ${jobId} đã gắn với script ${other}`, { otherScriptId: other });
    const open = openReservation(repos, scriptId);
    if (!open) throw new ExportError('NoReservation', `Script ${scriptId} không có reservation đang mở để liên kết`);
    if (open.jobId && open.jobId !== jobId) throw new ExportError('LinkMismatch', `Reservation ghi job ${open.jobId}, không phải ${jobId}`, { jobId: open.jobId, reservation: open });
    if (pad3(job.templateId) !== pad3(open.templateId)) throw new ExportError('LinkMismatch', `Job ${jobId} dùng mẫu ${job.templateId}, reservation dùng ${open.templateId}`);
    if (job.durationS !== undefined && job.durationS !== null && Number(job.durationS) !== open.durationS) throw new ExportError('LinkMismatch', `Job ${jobId} dài ${job.durationS}s, reservation ${open.durationS}s`);
    const why = typeof reason === 'string' ? reason.trim() : '';
    const forced = checkAge(open, { now, minAgeMs, force, why });
    try {
      await transition(repos, scriptId, 'exported', who, {
        bannedWords, now, reason: `Liên kết job LumReels có sẵn: job ${jobId}, mẫu ${open.templateId}, ${open.durationS}s (khôi phục reservation mồ côi)${why ? `: ${why}` : ''}`,
        patchExtra: { jobId }, auditExtra: { jobId, templateId: open.templateId, durationS: open.durationS, demo: open.demo === true, allowDemo: open.allowDemo === true, linkedJob: true, forced },
      });
    } catch (e) { throw new ExportError('ExportIncomplete', `Không chuyển được script sang exported (${e.message}); reservation vẫn mở`, { jobId, cause: e, reservation: open }); }
    await appendJsonl(file, { reservationId: open.reservationId, scriptId, at: iso(now), actor: who, event: 'completed', jobId, linked: true, forced }, { locked: true }).catch((e) => log('error', 'không ghi được dòng completed của exports.jsonl (liên kết job)', { scriptId, jobId, reason: String(e?.message ?? e).slice(0, 200) }));
    return { jobId };
  });
}

/**
 * exportToLumreels(scriptId, {repos, lumreels:{createJob, listTemplates}, templateId, durationS, actor, allowDemo, bannedWords, now}) -> {jobId}
 */
export async function exportToLumreels(scriptId, { repos, lumreels, templateId, durationS, actor, allowDemo = false, bannedWords, now } = {}) {
  const who = checkActor(actor);
  const script = repos.scripts.get(scriptId);
  if (!script) throw new ExportError('ScriptNotFound', `Không tìm thấy script: ${scriptId}`);
  if (script.status === 'exported' || script.jobId) throw alreadyExported(script);
  if (script.status !== 'approved') throw new ExportError('NotApproved', `Chỉ xuất được script đã duyệt (hiện: ${script.status})`);

  if (!EXPORT_DURATIONS.includes(durationS)) throw new ExportError('InvalidDuration', `Độ dài phải là một trong ${EXPORT_DURATIONS.join('|')} giây`);
  let ids = [];
  try { ids = (await lumreels.listTemplates()).map((t) => String(t.id)); } catch (e) { throw new ExportError('InvalidTemplate', `Không đọc được danh sách mẫu LumReels: ${e.message}`); }
  if (typeof templateId !== 'string' || !templateId.trim() || !ids.includes(templateId)) throw new ExportError('InvalidTemplate', `Mẫu LumReels không tồn tại: ${String(templateId)}`);

  // Kiểm lại lúc xuất: nội dung có thể đã đổi từ lúc duyệt.
  const issues = issuesFor(repos, script, bannedWords ?? DEFAULTS.bannedWords);
  const errors = errorsOf(issues);
  if (errors.length) throw new ExportError('ScriptNotClean', `Script còn ${errors.length} lỗi, không xuất được`, { issues });
  const isDemo = script.demo === true || issues.some((i) => i.code === 'demo_content');
  if (allowDemo !== true && isDemo) {
    throw new ExportError('DemoBlocked', 'Script chứa dữ liệu DEMO: không xuất sang LumReels (chỉ xuất khi cố ý cho phép demo)');
  }
  const content = String(script[`script${durationS}`] ?? '').trim();
  if (!content) throw new ExportError('InvalidContent', `script${durationS} đang rỗng`);
  if (content.length > MAX_CONTENT_CHARS) throw new ExportError('InvalidContent', `script${durationS} dài ${content.length} ký tự, LumReels nhận tối đa ${MAX_CONTENT_CHARS}`);

  // 1. giữ chỗ dưới khoá
  const file = exportsFile(repos);
  const reservationId = `rsv_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const row = (extra) => ({ reservationId, scriptId, at: iso(now), actor: who, ...extra });
  await withLock(file, async () => {
    const cur = repos.scripts.get(scriptId);
    if (!cur) throw new ExportError('ScriptNotFound', `Không tìm thấy script: ${scriptId}`);
    if (cur.status === 'exported' || cur.jobId) throw alreadyExported(cur);
    if (cur.status !== 'approved') throw new ExportError('NotApproved', `Chỉ xuất được script đã duyệt (hiện: ${cur.status})`);
    const open = openReservation(repos, scriptId);
    if (open) throw inProgress(open, lumreels.jobsDir);
    await appendJsonl(file, row({ event: 'reserved', templateId, durationS, demo: isDemo, allowDemo: allowDemo === true }), { locked: true });
  });

  // 2. tạo job (ngoài khoá)
  let job;
  try {
    job = await lumreels.createJob({ templateId, content, durationS, mode: 'manual', source: 'trendmind' });
    if (!job?.id) throw new Error('createJob không trả job.id');
  } catch (e) {
    let releaseError = null;
    try { await appendJsonl(file, row({ event: 'released', error: e.message })); } catch (re) { releaseError = re; }
    throw new ExportError('ExportFailed', `LumReels không tạo được job: ${e.message}${releaseError ? `. Ngoài ra KHÔNG ghi được dòng nhả reservation (${releaseError.message}): reservation vẫn mở, xem hướng dẫn release-orphan` : ''}`, { cause: e, ...(releaseError ? { releaseError } : {}) });
  }
  const jobId = job.id;

  // 3. ghi jobId vào reservation rồi CAS approved->exported
  try {
    await appendJsonl(file, row({ event: 'job_created', jobId }));
    await transition(repos, scriptId, 'exported', who, {
      bannedWords, now,
      reason: `Xuất sang LumReels: job ${jobId}, mẫu ${templateId}, ${durationS}s`,
      patchExtra: { jobId }, auditExtra: { jobId, templateId, durationS, demo: isDemo, allowDemo: allowDemo === true },
    });
  } catch (e) {
    let reservation = null;
    try { reservation = openReservation(repos, scriptId); } catch { /* exports.jsonl hỏng: vẫn báo jobId để người vận hành xử lý */ }
    throw new ExportError('ExportIncomplete', `Đã tạo job ${jobId} nhưng chưa chuyển script sang exported (${e.message}); reservation được giữ, không tạo job thứ hai`, { jobId, cause: e, reservation });
  }
  await appendJsonl(file, row({ event: 'completed', jobId })).catch((e) => log('error', 'không ghi được dòng completed của exports.jsonl', { scriptId, jobId, reason: String(e?.message ?? e).slice(0, 200) }));
  return { jobId, ...manualPostingInfo(script, jobId, lumreels) };
}
