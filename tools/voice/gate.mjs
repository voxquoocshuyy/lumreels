// Cổng giọng đọc: chỉ cho render bản final khi mọi câu nghe đúng VÀ người đã nghe thử, xác nhận. Không gọi TTS/ASR.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const REPORT = 'voice-report.json';
export const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw new Error(`${f} hỏng: ${e.message}`); } };
export const loadReport = (job) => readJson(path.join(job, REPORT));
export function saveReport(job, r) { const f = path.join(job, REPORT); fs.writeFileSync(`${f}.tmp`, `${JSON.stringify(r, null, 1)}\n`); fs.renameSync(`${f}.tmp`, f); }

/** Dấu vân tay của đúng bộ âm thanh đã nghe: đổi một câu hay một file là đổi dấu. */
export const fingerprint = (lines) => crypto.createHash('sha256').update(JSON.stringify(lines.map((l) => [l.text, l.sha]))).digest('hex');

/** Bản đã render mà chưa ai nghe: mang tên riêng để không bị nhầm là bản final. */
export const PENDING = 'out.CHO-NGHE.mp4';
export const videoFile = (job) => { const f = path.join(job, 'out.mp4'), w = path.join(job, PENDING); return fs.existsSync(w) && !fs.existsSync(f) ? w : f; };
export function markPending(job) { fs.renameSync(path.join(job, 'out.mp4'), path.join(job, PENDING)); }

/** Trả danh sách lý do chặn; rỗng = được render. pending: bỏ qua riêng bước người nghe (chỉ dùng cho bản chờ nghe). */
export function gateProblems(job, { pending = false } = {}) {
  const out = [], spec = readJson(path.join(job, 'scene', 'audio.json')), rep = loadReport(job);
  const lines = spec?.voice?.lines ?? [];
  if (!spec) return ['chưa có scene/audio.json'];
  if (!lines.length) return [];
  if (!rep) return [`chưa kiểm giọng đọc (không có ${REPORT}): chạy "make" trước`];
  if (rep.speaker !== spec.voice.speaker) out.push(`giọng trong audio.json là "${spec.voice.speaker}", bản đã kiểm là "${rep.speaker}"`);
  if (rep.lines.length !== lines.length) out.push(`audio.json có ${lines.length} câu, bản đã kiểm có ${rep.lines.length} câu`);
  rep.lines.forEach((l, i) => {
    const n = `câu ${i + 1}`;
    if (lines[i] && (lines[i].text !== l.text || (lines[i].say ?? null) !== (l.say ?? null))) out.push(`${n}: lời trong audio.json khác lời đã kiểm`);
    if (!l.ok && !l.acceptedBy) out.push(`${n}: máy nghe ra "${l.heard}", kịch bản là "${l.text}"`);
    const f = path.join(job, 'audio', l.file);
    if (!fs.existsSync(f)) out.push(`${n}: mất file ${l.file}`); else if (sha(f) !== l.sha) out.push(`${n}: file âm thanh đã đổi sau khi kiểm`);
  });
  if (pending) return out;
  if (!rep.approval) out.push('chưa có người nghe thử và xác nhận');
  else if (rep.approval.fingerprint !== fingerprint(rep.lines)) out.push('giọng đọc đã đổi sau khi xác nhận, cần nghe lại');
  return out;
}

const MACHINE = /^(claude|ai|bot|agent|system|auto|assistant|codex|gpt)\b/i;
export function approve(job, by, now = new Date()) {
  const rep = loadReport(job), name = String(by ?? '').trim();
  if (!rep) throw new Error('chưa có báo cáo giọng đọc');
  if (!name || MACHINE.test(name)) throw new Error('cần tên người đã nghe (--by "<tên>")');
  const bad = rep.lines.filter((l) => !l.ok && !l.acceptedBy).length;
  if (bad) throw new Error(`còn ${bad} câu nghe sai: đọc lại hoặc chấp nhận từng câu bằng "accept"`);
  rep.approval = { by: name, at: now.toISOString(), fingerprint: fingerprint(rep.lines) };
  saveReport(job, rep); const wait = path.join(job, PENDING); if (fs.existsSync(wait)) fs.renameSync(wait, path.join(job, 'out.mp4'));
  return rep.approval;
}
/** Người nghe thấy đúng dù máy nghe sai (tên riêng...). */
export function accept(job, n, by, note) {
  const rep = loadReport(job), l = rep?.lines[n - 1], name = String(by ?? '').trim();
  if (!l) throw new Error(`không có câu ${n}`);
  if (!name || MACHINE.test(name)) throw new Error('chỉ người mới được chấp nhận câu máy nghe sai');
  if (!String(note ?? '').trim()) throw new Error('cần ghi chú lý do (--note)');
  l.acceptedBy = name; l.note = note; saveReport(job, rep);
}
