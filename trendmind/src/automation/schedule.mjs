// Lịch chạy: parse cron 5 trường, isDue/nextFire, và runDue (chạy các job đến hạn dưới khoá toàn cục).
//
// Quy ước (đơn giản, có tài liệu):
//  - Cron 5 trường: phút giờ ngày-trong-tháng tháng ngày-trong-tuần. Hỗ trợ số, '*', danh sách 'a,b', khoảng 'a-b',
//    bước '*/n' và 'a-b/n'. Ngày trong tuần 0-7 (0 và 7 đều là Chủ nhật). KHÔNG hỗ trợ tên (JAN, MON): bị từ chối.
//  - Múi giờ: UTC cộng offsetMinutes (config.timezoneOffsetMinutes, mặc định 0). Không tính DST.
//  - Ngày-trong-tháng và ngày-trong-tuần cùng bị giới hạn (không bắt đầu bằng '*') => khớp nếu MỘT trong hai khớp (OR, như cron).
//  - isDue(cron, lastRunAt, now): lấy giờ chạy gần nhất <= now; đến hạn khi nó muộn hơn lastRunAt.
//    lastRunAt null/không hợp lệ: đến hạn khi có giờ chạy trong 24 giờ trước now (chưa từng chạy thì bù một lần).
//  - Tính toán có giới hạn: quét theo NGÀY tối đa 1500 ngày (không quét từng phút).
//
// Hướng dẫn gọi theo lịch từ bên ngoài (hệ thống không tự chạy nền). Mỗi phút hoặc mỗi 15 phút gọi `npm run tm -- run-due`:
//   cron:    */15 * * * *  cd /đường/dẫn/lumreels && source ~/.nvm/nvm.sh && nvm use 22 >/dev/null && npm run tm -- run-due >> /tmp/trendmind.log 2>&1
//   launchd (macOS): file ~/Library/LaunchAgents/vn.trendmind.rundue.plist với ProgramArguments là /bin/zsh -lc "cd /đường/dẫn/lumreels && npm run tm -- run-due"
//            và StartInterval 900 (giây); nạp bằng `launchctl load`.
// Hai lần gọi chồng nhau an toàn: run-due giữ khoá `run-due.lock`, mỗi job còn có khoá `run-<job>.lock` (dùng chung với nút "Chạy ngay").
import path from 'node:path';
import { acquireRunLock } from './lock.mjs';

export const JOB_NAMES = ['collect-daily', 'report-daily', 'research-weekly', 'ideas', 'refresh', 'performance-report'];

export class CronError extends Error {
  constructor(message) { super(message); this.name = 'CronError'; this.code = 'invalid_cron'; }
}

const FIELDS = [
  { name: 'phút', min: 0, max: 59 }, { name: 'giờ', min: 0, max: 23 }, { name: 'ngày-trong-tháng', min: 1, max: 31 },
  { name: 'tháng', min: 1, max: 12 }, { name: 'ngày-trong-tuần', min: 0, max: 7 },
];
const INT = /^\d{1,3}$/;

function parseField(text, spec) {
  const set = new Set();
  const items = text.split(',');
  for (const item of items) {
    if (item === '') throw new CronError(`cron: mục rỗng trong trường ${spec.name}`);
    const [rangePart, stepPart, ...extra] = item.split('/');
    if (extra.length) throw new CronError(`cron: bước không hợp lệ "${item}" (${spec.name})`);
    let step = 1;
    if (stepPart !== undefined) {
      if (!INT.test(stepPart) || Number(stepPart) < 1) throw new CronError(`cron: bước phải là số nguyên >= 1 ("${item}", ${spec.name})`);
      step = Number(stepPart);
    }
    let lo; let hi;
    if (rangePart === '*') { lo = spec.min; hi = spec.max; if (spec.name === 'ngày-trong-tuần') hi = 6; } else {
      const m = rangePart.split('-');
      if (m.length > 2 || !m.every((x) => INT.test(x))) throw new CronError(`cron: giá trị không hợp lệ "${item}" (${spec.name}; không hỗ trợ tên/chữ)`);
      lo = Number(m[0]); hi = m.length === 2 ? Number(m[1]) : lo;
      if (stepPart !== undefined && m.length === 1) throw new CronError(`cron: bước chỉ dùng với '*' hoặc khoảng ("${item}", ${spec.name})`);
      if (lo < spec.min || hi > spec.max) throw new CronError(`cron: ${spec.name} phải trong ${spec.min}-${spec.max} ("${item}")`);
      if (lo > hi) throw new CronError(`cron: khoảng ngược "${item}" (${spec.name})`);
    }
    for (let v = lo; v <= hi; v += step) set.add(v);
  }
  return set;
}

/** parseCron(str) -> {minute, hour, dom, month, dow: Set<number>, domStar, dowStar}. Ném CronError nếu sai. */
export function parseCron(cron) {
  if (typeof cron !== 'string') throw new CronError('cron phải là chuỗi');
  const parts = cron.trim().split(/\s+/);
  if (parts.length !== 5 || parts[0] === '') throw new CronError(`cron phải có đúng 5 trường (phút giờ ngày tháng thứ), nhận ${cron.trim() === '' ? 0 : parts.length}`);
  const [minute, hour, dom, month, dow] = parts.map((p, i) => parseField(p, FIELDS[i]));
  const dowNorm = new Set([...dow].map((v) => (v === 7 ? 0 : v)));
  return { minute, hour, dom, month, dow: dowNorm, domStar: parts[2].startsWith('*'), dowStar: parts[4].startsWith('*') };
}

const DAY = 86_400_000;
const MAX_DAYS = 1500; // ~4 năm: đủ cho ngày 29/2
const toMs = (v) => { const t = v instanceof Date ? v.getTime() : typeof v === 'number' ? v : Date.parse(v); return Number.isFinite(t) ? t : null; };

function dayMatches(p, dayStartLocal) {
  const d = new Date(dayStartLocal);
  if (!p.month.has(d.getUTCMonth() + 1)) return false;
  const domOk = p.dom.has(d.getUTCDate()); const dowOk = p.dow.has(d.getUTCDay());
  if (p.domStar && p.dowStar) return true;
  if (p.domStar) return dowOk;
  if (p.dowStar) return domOk;
  return domOk || dowOk;
}
const sortedHM = (p) => {
  const hs = [...p.hour].sort((a, b) => a - b); const ms = [...p.minute].sort((a, b) => a - b);
  return hs.flatMap((h) => ms.map((m) => h * 3_600_000 + m * 60_000));
};

/** Giờ chạy gần nhất <= now (Date) hoặc null nếu không có trong 1500 ngày. */
export function lastFire(cron, now, offsetMinutes = 0) {
  const p = typeof cron === 'string' ? parseCron(cron) : cron;
  const local = toMs(now) + offsetMinutes * 60_000;
  const hm = sortedHM(p);
  const today = Math.floor(local / DAY) * DAY;
  for (let i = 0; i < MAX_DAYS; i++) {
    const day = today - i * DAY;
    if (!dayMatches(p, day)) continue;
    for (let k = hm.length - 1; k >= 0; k--) if (day + hm[k] <= local) return new Date(day + hm[k] - offsetMinutes * 60_000);
  }
  return null;
}

/** Giờ chạy kế tiếp, nghiêm ngặt sau now (độ phân giải phút); null nếu không có trong 1500 ngày. */
export function nextFire(cron, now, offsetMinutes = 0) {
  const p = typeof cron === 'string' ? parseCron(cron) : cron;
  const local = toMs(now) + offsetMinutes * 60_000;
  const hm = sortedHM(p);
  const today = Math.floor(local / DAY) * DAY;
  for (let i = 0; i < MAX_DAYS; i++) {
    const day = today + i * DAY;
    if (!dayMatches(p, day)) continue;
    for (const x of hm) if (day + x > local) return new Date(day + x - offsetMinutes * 60_000);
  }
  return null;
}

export function isDue(cron, lastRunAt, now, offsetMinutes = 0) {
  const p = parseCron(cron);
  const nowMs = toMs(now);
  const fire = lastFire(p, nowMs, offsetMinutes);
  if (!fire) return false;
  const last = lastRunAt == null ? null : toMs(lastRunAt);
  if (last === null) return nowMs - fire.getTime() <= DAY;
  return fire.getTime() > last;
}

// ---- run-due ----
export const DEFAULT_RETRY_MINUTES = 15;
export const DEFAULT_MAX_RETRIES = 3;
/** Thời điểm chạy thành công gần nhất (ok|partial) của job, hoặc null. Dùng finishedAt (fallback startedAt). */
export function lastRunAt(repos, job) {
  const rows = repos.runs.list(job).filter((r) => r.status === 'ok' || r.status === 'partial');
  const r = rows.at(-1);
  return r ? (r.finishedAt ?? r.startedAt) : null;
}
export const lastErrorAt = (repos, job) => {
  const last = repos.runs.last(job);
  return last && last.status === 'error' ? (last.finishedAt ?? last.startedAt) : null;
};

/**
 * runDue({repos, config, http, llm, now, knowledgeDir, onJob?}) -> {locked, ran:[JobRun], skipped:[{job, reason}]}
 * Tuần tự dưới khoá toàn cục; job lỗi được thử lại sau tối thiểu config.automation.retryMinutes (mặc định 15).
 */
export async function runDue({ repos, config, http, llm, now, knowledgeDir, onJob } = {}) {
  const { runJob } = await import('./jobs.mjs'); // import trễ: tránh vòng phụ thuộc với config
  const release = await acquireRunLock(path.join(repos.dataDir, 'run-due.lock'));
  if (!release) return { locked: true, ran: [], skipped: [] };
  const ran = []; const skipped = [];
  try {
    const clock = () => (typeof now === 'function' ? now() : now ? new Date(now) : new Date());
    const offset = config.timezoneOffsetMinutes ?? 0;
    const retryMs = (config.automation?.retryMinutes ?? DEFAULT_RETRY_MINUTES) * 60_000;
    for (const [job, s] of Object.entries(config.schedules ?? {})) {
      if (!s.enabled) { skipped.push({ job, reason: 'disabled' }); continue; }
      const t = clock();
      if (!isDue(s.cron, lastRunAt(repos, job), t, offset)) { skipped.push({ job, reason: 'not_due' }); continue; }
      const errAt = lastErrorAt(repos, job);
      if (errAt && t.getTime() - Date.parse(errAt) < retryMs) { skipped.push({ job, reason: 'retry_wait' }); continue; }
      // Giới hạn thử lại (lưu ý: lần chạy tay từ UI/CLI bị lỗi cũng được tính vào hạn mức này, vì đếm theo dòng runs 'error'):
      // Giới hạn thử lại: tối đa 1 + maxRetries lần lỗi kể từ giờ chạy theo lịch gần nhất; sau đó chờ lần fire kế tiếp.
      const fire = lastFire(s.cron, t, offset);
      const maxRetries = s.maxRetries ?? DEFAULT_MAX_RETRIES;
      const errorsSinceFire = fire ? repos.runs.list(job).filter((r) => r.status === 'error' && Date.parse(r.startedAt) >= fire.getTime()).length : 0;
      if (errorsSinceFire >= 1 + maxRetries) { skipped.push({ job, reason: 'retry_exhausted' }); continue; }
      const run = await runJob(job, { repos, config, http, llm, now: t, knowledgeDir });
      if (run.busy) { skipped.push({ job, reason: 'running' }); continue; } // đang chạy từ UI/tiến trình khác
      ran.push(run);
      onJob?.(run);
    }
  } finally { await release(); }
  return { locked: false, ran, skipped };
}
