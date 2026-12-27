#!/usr/bin/env node
// Nén bản final để tải lên qua Chrome (giới hạn 10 MB mỗi file): node tools/video/nen.mjs <job> <thư mục ra>
// Chặn khi giọng chưa được người nghe xác nhận. Thoát 1 nếu bản nén khác bản gốc quá nhiều.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { gateProblems } from '../voice/gate.mjs';

export const LIMIT = 10_000_000, MIN_SSIM = 0.98;
/** Bitrate hình (kb/s) để cả file nằm dưới giới hạn, chừa 2% cho phần vỏ. */
export const videoKbps = (seconds, audioKbps, limit = LIMIT) => Math.floor((limit * 8 * 0.98) / 1000 / seconds - audioKbps);

const ff = (cmd, a) => { const r = spawnSync(cmd, a, { encoding: 'utf8', maxBuffer: 1 << 26 }); if (r.status !== 0) throw new Error(`${cmd}: ${r.stderr.trim().split('\n').slice(-2).join(' ')}`); return r; };
function main([arg, out]) {
  if (!arg || !out) throw new Error('dùng: node tools/video/nen.mjs <job> <thư mục ra>');
  const job = fs.existsSync(arg) ? path.resolve(arg) : path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'jobs', arg), src = path.join(job, 'out.mp4');
  const bad = gateProblems(job); if (bad.length) throw new Error(`CHƯA ĐƯỢC ĐĂNG:\n- ${bad.join('\n- ')}`);
  if (!fs.existsSync(src)) throw new Error(`không có ${src}`);
  fs.mkdirSync(out, { recursive: true }); const dst = path.join(out, `${path.basename(job)}.mp4`);
  if (fs.statSync(src).size < LIMIT) { fs.copyFileSync(src, dst); console.log(`${dst}\nđã dưới 10 MB, giữ nguyên bản gốc`); return; }
  const p = JSON.parse(ff('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,bit_rate', '-of', 'json', src]).stdout), audio = Math.ceil(Number(p.streams.find((s) => s.codec_type === 'audio')?.bit_rate ?? 0) / 1000), k = videoKbps(Number(p.format.duration), audio);
  const log = path.join(out, `.nen-${process.pid}`), enc = ['-c:v', 'libx264', '-preset', 'slow', '-b:v', `${k}k`, '-pix_fmt', 'yuv420p', '-passlogfile', log];
  try {
    ff('ffmpeg', ['-v', 'error', '-y', '-i', src, ...enc, '-pass', '1', '-an', '-f', 'null', '/dev/null']);
    ff('ffmpeg', ['-v', 'error', '-y', '-i', src, ...enc, '-pass', '2', '-c:a', 'copy', '-movflags', '+faststart', dst]);
  } finally { for (const f of fs.readdirSync(out)) if (f.startsWith(path.basename(log))) fs.rmSync(path.join(out, f)); }
  const size = fs.statSync(dst).size, ssim = Number(/All:([\d.]+)/.exec(ff('ffmpeg', ['-hide_banner', '-i', dst, '-i', src, '-lavfi', 'ssim', '-an', '-f', 'null', '-']).stderr)?.[1]);
  console.log(`${dst}\n${(size / 1e6).toFixed(2)} MB, hình ${k} kb/s, giống bản gốc ${ssim}`);
  if (size >= LIMIT) throw new Error('vẫn từ 10 MB trở lên'); if (!(ssim >= MIN_SSIM)) throw new Error(`mất nét quá nhiều (dưới ${MIN_SSIM}): nhờ người dùng kéo file gốc vào trang tải lên`);
}
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) { try { main(process.argv.slice(2)); } catch (e) { console.error(`LỖI: ${e.message}`); process.exit(1); } }
