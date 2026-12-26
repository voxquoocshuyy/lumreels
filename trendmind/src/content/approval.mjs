// Cổng duyệt: máy trạng thái script + nhật ký chỉ-thêm. Chỉ đi qua transition() (repo không cho đổi status bằng upsert/update).
//   draft -> pending_approval   (gửi duyệt: chạy checkScript, có lỗi mức error thì từ chối)
//   pending_approval -> approved  CHỈ actor.type === 'human' có tên khác rỗng VÀ checkScript (chạy lại lúc duyệt) không còn error
//   pending_approval -> draft     (từ chối: bắt buộc có lý do)
//   approved -> exported          (bước export sẽ làm sau; chỉ từ approved)
// Mọi cặp khác throw. Mỗi lần chuyển ghi đúng một dòng vào script-audit.jsonl SAU khi đổi trạng thái thành công.
// Duyệt đồng thời: đổi trạng thái là so-sánh-và-đặt dưới khoá (repos.scripts.transition) nên chỉ một bên thắng, bên kia nhận 'conflict'.
import { z } from 'zod';
import crypto from 'node:crypto';
import { SCRIPT_TRANSITIONS, SCRIPT_STATUSES } from '../storage/schemas.mjs';
import { ScriptStateError } from '../storage/repos.mjs';
import { DEFAULTS } from '../config/index.mjs';
import { checkScript, errorsOf } from './check.mjs';
import { foldForMatch } from '../util/fold.mjs';

export const TRANSITIONS = SCRIPT_TRANSITIONS;
const ACTOR_TYPES = ['human', 'system', 'llm'];

/** code: not_found | illegal_transition | invalid_actor | forbidden_actor | gate_refused | reason_required | conflict | not_editable | invalid_patch | audit_failed */
export class TransitionError extends Error {
  constructor(code, message, extra = {}) { super(message); this.name = 'TransitionError'; this.code = code; Object.assign(this, extra); }
}

// Khoá phụ cho bước xuất (allow-list): trường script / trường dòng audit.
const PATCH_EXTRA_KEYS = ['jobId'];
const AUDIT_EXTRA_KEYS = ['jobId', 'templateId', 'durationS', 'demo', 'allowDemo', 'linkedJob', 'forced'];

const iso = (now) => { const v = typeof now === 'function' ? now() : now; const d = v ? new Date(v) : new Date(); return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString(); };

const MAX_NAME = 80;
const FAKE_NAMES = new Set(['system', 'llm', 'ai', 'claude', 'bot']);
// Actor hợp lệ: type human|system|llm; name không rỗng, <= 80 ký tự, không có ký tự điều khiển (\p{Cc}).
function normActor(actor) {
  const name = typeof actor?.name === 'string' ? actor.name.trim() : '';
  if (!actor || typeof actor !== 'object' || !ACTOR_TYPES.includes(actor.type) || !name) {
    throw new TransitionError('invalid_actor', 'Actor không hợp lệ: cần {type: human|system|llm, name không rỗng}');
  }
  if (name.length > MAX_NAME || /\p{Cc}/u.test(name)) throw new TransitionError('invalid_actor', `Tên actor không hợp lệ (tối đa ${MAX_NAME} ký tự, không chứa ký tự điều khiển)`);
  return { type: actor.type, name };
}
// Người duyệt "human" không được mang tên của máy (system/llm/ai/claude/bot), kể cả chữ fullwidth/hoa thường: chống mạo danh bằng chính tả.
const isMachineName = (name) => FAKE_NAMES.has(foldForMatch(name));

/** Duyệt chủ đề (status -> approved): chỉ người thật (type human, tên không phải tên máy). Idempotent nếu đã approved. */
export async function approveTopic(repos, topicId, actor, { now } = {}) {
  const who = normActor(actor);
  if (who.type !== 'human') throw new TransitionError('forbidden_actor', 'Chỉ người (human) mới duyệt được chủ đề');
  if (isMachineName(who.name)) throw new TransitionError('invalid_actor', 'Tên người duyệt không được trùng tên máy (system/llm/ai/claude/bot)');
  if (!repos.topics.get(topicId)) throw new TransitionError('not_found', `Không tìm thấy chủ đề: ${topicId}`);
  return repos.topics.update(topicId, (cur) => {
    if (cur.status === 'archived') throw new TransitionError('illegal_transition', 'Chủ đề đã lưu trữ (archived), không duyệt được');
    return cur.status === 'approved' ? cur : { ...cur, status: 'approved', approvedBy: who.name, approvedByType: 'human', approvedAt: iso(now) };
  });
}

function need(repos, id) {
  const s = repos.scripts.get(id);
  if (!s) throw new TransitionError('not_found', `Không tìm thấy script: ${id}`);
  return s;
}

export function issuesFor(repos, script, bannedWords) {
  const claims = repos.claims.byTopic(script.topicId);
  const topic = repos.topics.get(script.topicId) ?? undefined;
  return checkScript(script, claims, { bannedWords: bannedWords ?? DEFAULTS.bannedWords, topic });
}

const mapRepoError = (e) => {
  if (e instanceof ScriptStateError) return new TransitionError(e.code === 'not_found' ? 'not_found' : e.code === 'conflict' ? 'conflict' : 'illegal_transition', e.message);
  return e;
};

/**
 * transition(repos, scriptId, to, actor, {bannedWords, now, reason}) -> Script đã cập nhật. Throw TransitionError.
 */
export async function transition(repos, scriptId, to, actor, { bannedWords, now, reason, patchExtra, auditExtra } = {}) {
  const cur = need(repos, scriptId);
  const from = cur.status;
  if (!SCRIPT_STATUSES.includes(to) || !(TRANSITIONS[from] ?? []).includes(to)) {
    throw new TransitionError('illegal_transition', `Không được chuyển trạng thái ${from} -> ${to}`);
  }
  const who = normActor(actor);
  const at = iso(now);
  let patch = { updatedAt: at };

  if (to === 'approved') {
    if (who.type !== 'human') throw new TransitionError('forbidden_actor', 'Chỉ người (actor.type = human) mới được duyệt script');
    if (isMachineName(who.name)) throw new TransitionError('invalid_actor', 'Tên người duyệt không được trùng tên máy (system/llm/ai/claude/bot)');
    patch = { ...patch, approvedBy: who.name, approvedByType: 'human', approvedAt: at };
  }
  if (to === 'draft') {
    const why = typeof reason === 'string' ? reason.trim() : '';
    if (!why) throw new TransitionError('reason_required', 'Từ chối cần nêu lý do');
    patch = { ...patch, lastRejection: { reason: why, by: who.name, at } };
    reason = why;
  }
  // patchExtra/auditExtra: chỉ dùng khi xuất (jobId...); patchExtra đặt TRƯỚC nên không ghi đè status/dấu duyệt/dấu export.
  const badKeys = [...Object.keys(patchExtra ?? {}).filter((k) => !PATCH_EXTRA_KEYS.includes(k)), ...Object.keys(auditExtra ?? {}).filter((k) => !AUDIT_EXTRA_KEYS.includes(k))];
  if (badKeys.length) throw new TransitionError('invalid_patch', `patchExtra/auditExtra không nhận khoá: ${badKeys.join(', ')}`);
  if (to === 'exported') patch = { ...(patchExtra ?? {}), ...patch, exportedAt: at, exportedBy: who.name };

  // Kiểm checkScript BÊN TRONG khoá ghi, trên đúng bản sẽ được lưu: sửa chen ngang (reviseScript) không thể để lọt văn bản chưa kiểm.
  let issues = [];
  let prev = null;
  const guard = (c) => {
    prev = c;
    if (to !== 'pending_approval' && to !== 'approved') return;
    issues = issuesFor(repos, c, bannedWords);
    const errors = errorsOf(issues);
    if (errors.length) throw new TransitionError('gate_refused', `Script còn ${errors.length} lỗi, chưa thể ${to === 'approved' ? 'duyệt' : 'gửi duyệt'}`, { issues });
  };
  let next;
  try { next = await repos.scripts.transition(scriptId, from, to, patch, guard); } catch (e) { throw mapRepoError(e); }
  try {
    await repos.scriptAudit.append({
      scriptId, from, to, at, actor: who, ...(reason ? { reason: String(reason).trim() } : {}), issuesSnapshot: issues, ...(auditExtra ?? {}),
    });
  } catch (e) {
    // Ghi audit lỗi: hoàn tác trạng thái để nhật ký và dữ liệu không lệch nhau; hoàn tác không được thì báo rõ stateChanged:true.
    let reverted = true;
    try { await repos.scripts.revert(scriptId, next, prev); } catch { reverted = false; }
    throw new TransitionError('audit_failed', reverted
      ? `Ghi nhật ký thất bại (${e.message}); đã hoàn tác, trạng thái vẫn là ${from}`
      : `Ghi nhật ký thất bại (${e.message}) và KHÔNG hoàn tác được: script đã ở trạng thái ${to} nhưng chưa có dòng nhật ký`, { stateChanged: !reverted });
  }
  return next;
}

// Trường được sửa; KHÔNG gồm status/approvedBy/approvedAt/parentId... (strict: trường lạ bị từ chối).
const text = (max) => z.string().max(max);
export const PatchSchema = z.strictObject({
  title: text(300), hook3s: text(600), script30: text(3000), script45: text(4000), script60: text(5000), voiceover: text(6000),
  caption: text(2000), cta: text(600), hashtags: z.array(text(80)).max(20), visuals: z.array(text(400)).max(20),
  platformVariants: z.record(z.string(), z.any()), citations: z.array(z.string().min(1)).max(50),
}).partial();

/**
 * reviseScript(repos, scriptId, patch, actor, {now}) -> Script (bản sửa tại chỗ hoặc bản sao mới).
 *  draft: sửa tại chỗ; pending_approval: chặn (not_editable); approved/exported: tạo bản nháp MỚI (parentId), bản gốc giữ nguyên.
 */
export async function reviseScript(repos, scriptId, patch, actor, { now } = {}) {
  const cur = need(repos, scriptId);
  const p = PatchSchema.safeParse(patch ?? {});
  if (!p.success) {
    const bad = p.error.issues.map((i) => `${i.path.join('.') || (i.keys ?? []).join(', ')}: ${i.message}`).join('; ');
    throw new TransitionError('invalid_patch', `Không được sửa trường: ${bad}`);
  }
  const who = normActor(actor);
  const at = iso(now);
  if (cur.status === 'pending_approval') throw new TransitionError('not_editable', 'Script đang chờ duyệt: hãy từ chối (về nháp) trước khi sửa');
  if (cur.status === 'draft') {
    try {
      return await repos.scripts.update(scriptId, (c) => {
        if (c.status !== 'draft') throw new ScriptStateError('conflict', `Script đã đổi trạng thái (hiện ${c.status})`);
        return { ...c, ...p.data, updatedAt: at };
      });
    } catch (e) { throw mapRepoError(e); }
  }
  // approved | exported -> bản sao nháp mới; không mang dấu duyệt / lý do từ chối / dấu export
  const { id: _i, status: _s, approvedBy: _a, approvedByType: _t, approvedAt: _d, lastRejection: _r, exportedAt: _e, exportedBy: _x, jobId: _j, ...rest } = cur;
  const copyId = `script_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  // Ghi audit TRƯỚC khi tạo bản sao: audit lỗi thì chưa có gì được tạo (không có bản nháp mồ côi); tạo bản sao lỗi thì ghi dòng huỷ bù trừ.
  const row = { scriptId: copyId, from: null, to: 'draft', at, actor: who, issuesSnapshot: [] };
  try { await repos.scriptAudit.append({ ...row, reason: `Bản sửa từ script ${scriptId} (${cur.status})` }); } catch (e) {
    throw new TransitionError('audit_failed', `Ghi nhật ký thất bại (${e.message}); chưa tạo bản sửa`, { stateChanged: false });
  }
  try {
    return await repos.scripts.upsert({ ...rest, ...p.data, id: copyId, parentId: scriptId, status: 'draft', createdAt: at, updatedAt: at });
  } catch (e) {
    await repos.scriptAudit.append({ ...row, reason: `Huỷ: không tạo được bản sửa ${copyId} (${e.message})` }).catch(() => {});
    throw e;
  }
}
