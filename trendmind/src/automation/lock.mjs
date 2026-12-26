// Khoá file liên tiến trình cho automation (run-due toàn cục và run-<job> theo job).
// Lấy khoá: open 'wx' (nguyên tử) ghi {pid, token}. Khoá chết (pid không sống hoặc quá cũ) chỉ được gỡ bởi MỘT bên giữ file claim
// `<lock>.reclaim` (open 'wx'); bên giữ claim kiểm lại nội dung khoá y như lúc phán đoán rồi mới unlink. Không bao giờ rm rồi tạo mù.
import fsp from 'node:fs/promises';
import path from 'node:path';

const LOCK_STALE_MS = 6 * 3_600_000;
const CLAIM_STALE_MS = 30_000;
const UNREADABLE_STALE_MS = 10_000; // file rỗng/hỏng chỉ coi là chết khi đã cũ hơn mức này

const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const readText = async (f) => { try { return await fsp.readFile(f, 'utf8'); } catch { return null; } };

async function judgeStale(file) {
  let st; try { st = await fsp.stat(file); } catch { return { stale: false, gone: true }; }
  const text = await readText(file);
  let info = null; try { info = JSON.parse(text); } catch { /* khoá hỏng */ }
  const age = Date.now() - st.mtimeMs;
  const valid = info && Number.isInteger(info.pid);
  const stale = valid ? (!pidAlive(info.pid) || age > LOCK_STALE_MS) : age > UNREADABLE_STALE_MS;
  return { stale, text };
}

/** Trả hàm nhả khoá (async, chỉ xoá khoá của chính mình theo token), hoặc null nếu khoá đang bị giữ bởi bên sống. */
export async function acquireRunLock(file) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const token = `${process.pid}.${Math.random().toString(36).slice(2)}`;
  for (let attempt = 0; attempt < 4; attempt++) {
    // Ghi nội dung vào file tạm rồi link() vào chỗ khoá: link nguyên tử và thất bại EEXIST nếu khoá đã có,
    // nên file khoá không bao giờ tồn tại ở dạng rỗng/ghi dở.
    const tmp = `${file}.${token}.tmp`;
    try {
      await fsp.writeFile(tmp, JSON.stringify({ pid: process.pid, token, at: new Date().toISOString() }), { flag: 'wx' });
      try { await fsp.link(tmp, file); } finally { await fsp.rm(tmp, { force: true }); }
      return async () => {
        try { if (JSON.parse(await fsp.readFile(file, 'utf8')).token === token) await fsp.rm(file, { force: true }); } catch { /* đã mất */ }
      };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
    const j = await judgeStale(file);
    if (j.gone) continue; // khoá vừa được nhả: thử lại
    if (!j.stale) return null;
    const claim = `${file}.reclaim`;
    let fh;
    try { fh = await fsp.open(claim, 'wx'); } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      try { if (Date.now() - (await fsp.stat(claim)).mtimeMs > CLAIM_STALE_MS) await fsp.rm(claim, { force: true }); } catch { /* ignore */ }
      return null; // bên khác đang gỡ khoá chết: coi như bận
    }
    try {
      await fh.close();
      if ((await readText(file)) === j.text) await fsp.rm(file, { force: true }); // vẫn đúng khoá chết đã phán đoán
    } finally { await fsp.rm(claim, { force: true }); }
  }
  return null;
}
