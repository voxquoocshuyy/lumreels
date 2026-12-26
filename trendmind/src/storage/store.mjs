// Lưu trữ file: JSON ghi nguyên tử, JSONL chỉ thêm, khoá file liên tiến trình.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { log } from '../util/log.mjs';

const STALE_LOCK_MS = 30_000;
const HEARTBEAT_MS = 10_000;
const LOCK_TIMEOUT_MS = 60_000;
let tmpCounter = 0;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function readJson(file, fallback) {
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return fallback;
    throw e;
  }
  if (raw.trim() === '') return fallback;
  try { return JSON.parse(raw); } catch (e) { throw new Error(`readJson: JSON hỏng ở ${file}: ${e.message}`); }
}

export async function writeJsonAtomic(file, data) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${++tmpCounter}.tmp`;
  try {
    await fsp.writeFile(tmp, JSON.stringify(data, null, 2) + '\n');
    await fsp.rename(tmp, file);
  } catch (e) {
    await fsp.rm(tmp, { force: true });
    throw e;
  }
}

// Ghi text nguyên tử (tmp + rename), cùng cách với writeJsonAtomic.
export async function writeTextAtomic(file, text) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${++tmpCounter}.tmp`;
  try {
    await fsp.writeFile(tmp, text);
    await fsp.rename(tmp, file);
  } catch (e) {
    await fsp.rm(tmp, { force: true });
    throw e;
  }
}

const readToken = async (lockFile) => { try { return await fsp.readFile(lockFile, 'utf8'); } catch { return null; } };

// Gỡ khoá chết, một người một lần: phải giữ file claim `<lock>.reclaim` (open 'wx') mới được đụng khoá chết.
// Trong lúc giữ claim: kiểm lại token + mtime ngay trước khi unlink, nên không bao giờ gỡ khoá sống.
// Không rename/link-back: không còn khoảng hở cho người thứ ba chen vào.
async function removeIfStale(lockFile, staleMs, hook) {
  let st; let seen;
  try { st = await fsp.stat(lockFile); seen = await readToken(lockFile); } catch { return; }
  if (Date.now() - st.mtimeMs <= staleMs) return;
  const claim = `${lockFile}.reclaim`;
  const claimToken = `${process.pid}.${crypto.randomBytes(8).toString('hex')}`;
  try {
    const fh = await fsp.open(claim, 'wx');
    try { await fh.writeFile(claimToken); } finally { await fh.close(); }
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    // claim đang có: nếu chính nó chết (quá staleMs) thì gỡ (kiểm token ngay trước khi xoá); còn tươi thì lùi, vòng acquire thử lại.
    try {
      const cst = await fsp.stat(claim); const ct = await readToken(claim);
      if (Date.now() - cst.mtimeMs > staleMs && (await readToken(claim)) === ct) await fsp.rm(claim, { force: true });
    } catch { /* đã biến mất */ }
    return;
  }
  try {
    if (hook) await hook();
    const nst = await fsp.stat(lockFile).catch(() => null);
    if (nst && (await readToken(lockFile)) === seen && Date.now() - nst.mtimeMs > staleMs) {
      await fsp.rm(lockFile, { force: true });
      log('warn', 'withLock: đã bỏ khoá chết', { lockFile });
    }
    await cleanLeftovers(lockFile, staleMs);
  } finally {
    if ((await readToken(claim)) === claimToken) await fsp.rm(claim, { force: true });
  }
}

// Dọn file `.lock.stale.*` còn sót từ phiên bản cũ/crash.
async function cleanLeftovers(lockFile, staleMs) {
  const dir = path.dirname(lockFile); const prefix = `${path.basename(lockFile)}.stale.`;
  let names; try { names = await fsp.readdir(dir); } catch { return; }
  for (const n of names.filter((x) => x.startsWith(prefix))) {
    try { const st = await fsp.stat(path.join(dir, n)); if (Date.now() - st.mtimeMs > staleMs) await fsp.rm(path.join(dir, n), { force: true }); } catch { /* bỏ */ }
  }
}

async function acquire(lockFile, { timeoutMs, staleMs, hook }) {
  await fsp.mkdir(path.dirname(lockFile), { recursive: true });
  const token = `${process.pid}.${crypto.randomBytes(8).toString('hex')}`;
  const started = Date.now();
  for (let attempt = 0; ; attempt++) {
    try {
      const fh = await fsp.open(lockFile, 'wx');
      try { await fh.writeFile(token); } finally { await fh.close(); }
      return token;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
    await removeIfStale(lockFile, staleMs, hook);
    if (Date.now() - started > timeoutMs) throw Object.assign(new Error(`withLock: hết thời gian chờ khoá ${lockFile}`), { code: 'LOCK_TIMEOUT' });
    await sleep(Math.min(5 + attempt * 2, 50) + Math.random() * 10);
  }
}

// Hàng đợi trong tiến trình để công bằng; khoá file lo phần liên tiến trình.
const queues = new Map();

// opts (chủ yếu cho test): timeoutMs, staleMs, onStaleSeen (hook giữa stat và rename).
export async function withLock(file, fn, opts = {}) {
  const key = path.resolve(file);
  const prev = queues.get(key) ?? Promise.resolve();
  let release;
  const mine = new Promise((r) => { release = r; });
  const tail = prev.then(() => mine);
  queues.set(key, tail);
  await prev;
  const lockFile = `${key}.lock`;
  const cfg = { timeoutMs: opts.timeoutMs ?? LOCK_TIMEOUT_MS, staleMs: opts.staleMs ?? STALE_LOCK_MS, hook: opts.onStaleSeen };
  let hb; let token = null;
  try {
    token = await acquire(lockFile, cfg);
    // heartbeat để fn chạy lâu không bị coi là khoá chết; chỉ chạm khoá của mình
    hb = setInterval(async () => {
      if ((await readToken(lockFile)) !== token) return;
      const t = new Date(); fsp.utimes(lockFile, t, t).catch((e) => log('warn', 'withLock: heartbeat không chạm được khoá (có thể bị coi là khoá chết)', { lockFile, reason: e?.code ?? String(e?.message ?? e) }));
    }, HEARTBEAT_MS);
    hb.unref();
    return await fn();
  } finally {
    if (hb) clearInterval(hb);
    // chỉ nhả khoá nếu đã nắm và vẫn còn là của mình (không xoá khoá của chủ mới)
    // rm lỗi chỉ log: không được che lỗi gốc của fn() (ném từ finally sẽ thay thế nó)
    try { if (token !== null && (await readToken(lockFile)) === token) await fsp.rm(lockFile, { force: true }); } catch (e) { log('error', 'withLock: không nhả được khoá', { lockFile, reason: e?.code ?? String(e?.message ?? e) }); }
    release();
    if (queues.get(key) === tail) queues.delete(key);
  }
}

// opts.locked = true: người gọi đã giữ withLock(file) (tránh khoá lồng).
export async function appendJsonl(file, rec, opts = {}) {
  const line = JSON.stringify(rec) + '\n';
  const doAppend = async () => {
    await fsp.mkdir(path.dirname(file), { recursive: true });
    let prefix = '';
    try {
      const fh = await fsp.open(file, 'r');
      try {
        const { size } = await fh.stat();
        if (size > 0) {
          const b = Buffer.alloc(1);
          await fh.read(b, 0, 1, size - 1);
          if (b[0] !== 0x0a) prefix = '\n'; // dòng cuối dang dở: tách ra để bản ghi mới nguyên vẹn
        }
      } finally { await fh.close(); }
    } catch (e) { if (e.code !== 'ENOENT') throw e; }
    await fsp.appendFile(file, prefix + line);
  };
  if (opts.locked) return doAppend();
  return withLock(file, doAppend);
}

// Ghi nhiều bản ghi bằng MỘT lần appendFile (cùng quy tắc dòng cuối dang dở như appendJsonl).
export async function appendJsonlMany(file, recs, opts = {}) {
  if (!recs.length) return;
  const run = async () => {
    await fsp.mkdir(path.dirname(file), { recursive: true });
    let prefix = '';
    try {
      const fh = await fsp.open(file, 'r');
      try {
        const { size } = await fh.stat();
        if (size > 0) { const b = Buffer.alloc(1); await fh.read(b, 0, 1, size - 1); if (b[0] !== 0x0a) prefix = '\n'; }
      } finally { await fh.close(); }
    } catch (e) { if (e.code !== 'ENOENT') throw e; }
    await fsp.appendFile(file, prefix + recs.map((r) => JSON.stringify(r) + '\n').join(''));
  };
  if (opts.locked) return run();
  return withLock(file, run);
}

// Trả { records, corrupt, truncatedTail }. Dòng cuối không kết thúc bằng "\n" và không parse được = dang dở (bỏ, không tính hỏng).
export function readJsonlStats(file) {
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return { records: [], corrupt: 0, truncatedTail: false };
    throw e;
  }
  const endsClean = raw === '' || raw.endsWith('\n');
  const lines = raw.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  const records = [];
  let corrupt = 0;
  let truncatedTail = false;
  lines.forEach((line, i) => {
    if (line.trim() === '') return;
    try { records.push(JSON.parse(line)); } catch {
      if (i === lines.length - 1 && !endsClean) truncatedTail = true;
      else corrupt++;
    }
  });
  return { records, corrupt, truncatedTail };
}

// out (tuỳ chọn): đối tượng nhận { corrupt, truncatedTail } mà không đổi kiểu trả về.
export function readJsonl(file, out) {
  const { records, corrupt, truncatedTail } = readJsonlStats(file);
  if (out) { out.corrupt = corrupt; out.truncatedTail = truncatedTail; }
  if (corrupt > 0) log('warn', 'readJsonl: bỏ qua dòng hỏng', { file: path.basename(file), corrupt });
  return records;
}
