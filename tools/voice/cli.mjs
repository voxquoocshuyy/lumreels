#!/usr/bin/env node
// Giọng đọc cho video: tạo, nghe lại bằng máy, cho người nghe thử, rồi mới render.
//   node tools/voice/cli.mjs make    <job> <lines.json> [--voice "Thanh Bình"] [--max 8] [--only 3,7]
//   node tools/voice/cli.mjs check   <job>                      nghe lại các câu hiện có theo scene/audio.json
//   node tools/voice/cli.mjs preview <job>                      ghép voice-preview.mp3 để người nghe thử
//   node tools/voice/cli.mjs accept  <job> <câu> --by "<tên>" --note "<lý do>"
//   node tools/voice/cli.mjs approve <job> --by "<tên>"
//   node tools/voice/cli.mjs gate    <job>                      thoát 1 nếu chưa được render
//   node tools/voice/cli.mjs render  <job> [--quality delivery]  gate -> render -> nghe lại file final
//   node tools/voice/cli.mjs render  <job> --cho-nghe            render khi máy nghe đúng nhưng người chưa nghe: ra out.CHO-NGHE.mp4
//   node tools/voice/cli.mjs final   <job>                      nghe lại file final sau khi trộn lại tiếng
// lines.json: { "aliases": {"Citi":["City"]}, "lines": [{"text": "...", "say": "..."}] }
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { synthVoice, toSpeech } from '../../engine/audio/voice.mjs';
import { compareLine, tokens, tooFast } from './match.mjs';
import { PENDING, REPORT, accept, approve, gateProblems, loadReport, markPending, saveReport, sha, videoFile } from './gate.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PY = process.env.LUMREELS_PYTHON || path.join(ROOT, '.venv', 'bin', 'python');
const MODEL = process.env.VOICE_ASR_MODEL || path.join(ROOT, '.venv', 'models', 'whisper-large-v3-turbo');
const { values: o, positionals: a } = parseArgs({ allowPositionals: true, options: { voice: { type: 'string', default: 'Thanh Bình' }, max: { type: 'string', default: '8' }, only: { type: 'string' }, by: { type: 'string' }, note: { type: 'string' }, quality: { type: 'string', default: 'delivery' }, 'cho-nghe': { type: 'boolean', default: false } } });
const [cmd, jobArg, extra] = a;
const die = (m) => { console.error(`LỖI: ${m}`); process.exit(1); };
if (!cmd || !jobArg) die('dùng: node tools/voice/cli.mjs <make|check|preview|accept|approve|gate|render> <thư mục job>');
const job = path.resolve(fs.existsSync(jobArg) ? jobArg : path.join(ROOT, 'jobs', jobArg));
if (!fs.existsSync(path.join(job, 'job.json'))) die(`không phải thư mục job: ${job}`);
const audio = path.join(job, 'audio');

function speech(mode, cfg, onRow) {
  for (const [f, how] of [[PY, 'tạo .venv rồi pip install vieneu faster-whisper'], [MODEL, 'tải mô hình Whisper, xem SKILL.md']]) if (!fs.existsSync(f)) die(`thiếu ${f}: ${how}`);
  const inp = path.join(audio, `.speech-${process.pid}.json`); fs.mkdirSync(audio, { recursive: true }); fs.writeFileSync(inp, JSON.stringify({ ...cfg, model: MODEL }));
  return new Promise((ok, no) => {
    const p = spawn(PY, [path.join(ROOT, 'tools', 'voice', 'speech.py'), mode, inp], { env: { ...process.env, PYTHONIOENCODING: 'utf-8' } }); let buf = '', err = '';
    p.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); if (l.startsWith('{')) onRow(JSON.parse(l)); } });
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', no); p.on('close', (c) => { fs.rmSync(inp, { force: true }); c === 0 ? ok() : no(new Error(`speech.py thoát ${c}: ${err.trim().split('\n').slice(-3).join(' ')}`)); });
  });
}
const cacheName = (l, voice) => `voice-${crypto.createHash('sha1').update(`vieneu|${voice}|${toSpeech(l.say || l.text, 'vi')}`).digest('hex').slice(0, 12)}.wav`;
const judge = (l, heard, dur, aliases) => { const c = compareLine(l.text, heard, aliases), fast = tooFast(l.text, dur, aliases); return { ok: c.ok && !fast, errors: c.errors + (fast ? 1 : 0), missing: c.missing, extra: c.extra, fast }; };
const print = (r) => r.lines.forEach((l, i) => console.log(`${l.ok ? 'ĐẠT ' : l.acceptedBy ? 'NHẬN' : 'SAI '} ${String(i + 1).padStart(2)} ${l.dur.toFixed(2)}s | ${l.text}${l.ok ? '' : `\n          máy nghe: ${l.heard}${l.fast ? ' (đọc quá nhanh)' : ''}`}`));

async function make() {
  const src = JSON.parse(fs.readFileSync(extra ?? die('thiếu lines.json'), 'utf8')), L = src.lines ?? src, aliases = src.aliases ?? {}, voice = o.voice, tmp = path.join(audio, 'takes');
  const old = loadReport(job), only = o.only ? new Set(o.only.split(',').map(Number)) : null, best = new Map();
  L.forEach((l, i) => { const p = old?.lines.find((q) => q.ok && q.text === l.text && (q.say ?? null) === (l.say ?? null)); if (p && old.speaker === voice && p.ok && !(only?.has(i + 1)) && fs.existsSync(path.join(audio, p.file)) && sha(path.join(audio, p.file)) === p.sha) best.set(i, { keep: p }); });
  fs.rmSync(tmp, { recursive: true, force: true });
  for (let k = 0; k < Number(o.max); k++) {
    const todo = L.map((l, i) => i).filter((i) => !best.get(i)?.keep && !best.get(i)?.ok); if (!todo.length) break;
    console.log(`lượt ${k + 1}: ${todo.length} câu`);
    await speech('takes', { voice, outDir: tmp, items: todo.map((i) => ({ id: String(i), say: toSpeech(L[i].say || L[i].text, 'vi'), takes: 1, from: k })) }, (r) => {
      const i = Number(r.id); if (!r.ok) return; const q = { ...r, ...judge(L[i], r.heard, r.dur, aliases) }, b = best.get(i);
      if (!b || q.errors < b.errors || (q.errors === b.errors && q.minProb > b.minProb)) best.set(i, q);
    });
  }
  const lines = [], meta = path.join(audio, 'voice-meta.json'); const cache = fs.existsSync(meta) ? JSON.parse(fs.readFileSync(meta, 'utf8')) : {};
  L.forEach((l, i) => { const b = best.get(i); if (!b) die(`câu ${i + 1}: không tạo được lượt nào`); if (!b.keep) { const n = cacheName(l, voice); fs.copyFileSync(b.file, path.join(audio, n)); delete cache[n]; } });
  fs.writeFileSync(meta, JSON.stringify(cache));
  const dur = await synthVoice(L.map((l) => ({ t: 0, ...l })), audio, { engine: 'vieneu', voice, fallback: false }); // file đã có: chỉ chuẩn hoá âm lượng, không đọc lại
  L.forEach((l, i) => { const b = best.get(i), file = path.basename(dur[i].file); lines.push(b.keep ? b.keep : { text: l.text, ...(l.say ? { say: l.say } : {}), file, dur: Number(dur[i].dur.toFixed(3)), sha: sha(dur[i].file), heard: b.heard, ok: b.ok, fast: b.fast }); });
  const rep = { speaker: voice, aliases, madeAt: new Date().toISOString(), lines, ...(old?.approval ? { approval: old.approval } : {}) }; saveReport(job, rep); fs.rmSync(tmp, { recursive: true, force: true }); print(rep);
  const bad = lines.filter((l) => !l.ok).length; console.log(bad ? `CÒN ${bad} CÂU SAI: sửa "say" rồi chạy lại make` : 'Mọi câu nghe đúng. Bước tiếp: preview, cho người nghe, approve.'); if (bad) process.exitCode = 1;
}
async function check() {
  const spec = JSON.parse(fs.readFileSync(path.join(job, 'scene', 'audio.json'), 'utf8')), voice = spec.voice?.speaker, L = spec.voice?.lines ?? [], old = loadReport(job), aliases = old?.aliases ?? {}, H = new Map();
  if (!L.length) return console.log('Video không có lời đọc.');
  const files = L.map((l) => path.join(audio, cacheName(l, voice))); const lost = files.findIndex((f) => !fs.existsSync(f)); if (lost >= 0) die(`câu ${lost + 1}: chưa có file giọng`);
  await speech('hear', { files }, (r) => H.set(r.file, r));
  const rep = { speaker: voice, aliases, madeAt: new Date().toISOString(), lines: L.map((l, i) => { const h = H.get(files[i]), j = judge(l, h.heard, h.dur, aliases); return { text: l.text, ...(l.say ? { say: l.say } : {}), file: path.basename(files[i]), dur: h.dur, sha: sha(files[i]), heard: h.heard, ok: j.ok, fast: j.fast }; }), ...(old?.approval ? { approval: old.approval } : {}) };
  saveReport(job, rep); print(rep); if (rep.lines.some((l) => !l.ok)) process.exitCode = 1;
}
function preview() {
  const rep = loadReport(job) ?? die(`chưa có ${REPORT}`), out = path.join(job, 'voice-preview.mp3'), args = ['-v', 'error', '-y']; rep.lines.forEach((l) => args.push('-i', path.join(audio, l.file)));
  args.push('-filter_complex', `${rep.lines.map((_, i) => `[${i}:a]apad=pad_dur=0.45[a${i}]`).join(';')};${rep.lines.map((_, i) => `[a${i}]`).join('')}concat=n=${rep.lines.length}:v=0:a=1`, '-b:a', '128k', out);
  const r = spawnSync('ffmpeg', args, { encoding: 'utf8' }); if (r.status !== 0) die(r.stderr); console.log(out);
}
async function render() {
  const pending = o['cho-nghe'], bad = gateProblems(job, { pending }); if (bad.length) die(`CHƯA ĐƯỢC RENDER:\n- ${bad.join('\n- ')}`);
  const r = spawnSync(process.execPath, [path.join(ROOT, 'cli.mjs'), 'render', path.basename(job), '--quality', o.quality], { cwd: ROOT, stdio: 'inherit', env: { ...process.env, LUMREELS_PYTHON: PY } }); if (r.status !== 0) die('render lỗi');
  const again = gateProblems(job, { pending }); if (again.length) die(`giọng đọc đổi trong lúc render:\n- ${again.join('\n- ')}`);
  if (pending && gateProblems(job).length) { markPending(job); console.log(`CHƯA CÓ NGƯỜI NGHE: ${PENDING}. Người nghe xong thì chạy approve, file tự đổi thành out.mp4.`); }
  await final();
}
/** Nghe liền cả file video cuối (đã trộn nhạc), như người xem nghe. Cắt từng câu làm máy mất ngữ cảnh và báo sai oan.
 * Chữ THỪA chỉ để tham khảo: Whisper hay tự bịa câu chào ở đoạn chỉ có nhạc. */
async function final() {
  if (fs.existsSync(path.join(job, PENDING)) && fs.existsSync(path.join(job, 'out.mp4')) && gateProblems(job).length) markPending(job); // vừa trộn lại tiếng
  const mp4 = videoFile(job), rep = loadReport(job), spec = JSON.parse(fs.readFileSync(path.join(job, 'scene', 'audio.json'), 'utf8')), L = spec.voice?.lines ?? []; if (!L.length) return;
  const p = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', mp4], { encoding: 'utf8' }); if (!p.stdout.trim()) die('out.mp4 KHÔNG CÓ TIẾNG');
  let heard = ''; await speech('hear', { files: [mp4] }, (r) => { heard = r.heard; });
  const want = L.map((l) => l.text).join(' '), c = compareLine(want, heard, rep.aliases), total = tokens(want, rep.aliases).length;
  saveReport(job, { ...rep, final: { at: new Date().toISOString(), sha: sha(mp4), heard, missing: c.missing, extra: c.extra, total } });
  console.log(`file final: nghe đúng ${total - c.missing.length}/${total} tiếng${c.missing.length ? `; cần nghe lại: ${c.missing.join(', ')}` : ''}${c.extra.length ? `; máy nghe thừa: ${c.extra.join(' ')}` : ''}`);
  if (c.missing.length > Math.max(3, total * 0.04)) die('file final sai quá nhiều tiếng: hạ nhạc và tiếng động che lời rồi trộn lại');
}
try {
  if (cmd === 'make') await make(); else if (cmd === 'check') await check(); else if (cmd === 'preview') preview(); else if (cmd === 'render') await render(); else if (cmd === 'final') await final();
  else if (cmd === 'accept') { accept(job, Number(extra), o.by, o.note); console.log('đã ghi nhận'); } else if (cmd === 'approve') { const r = approve(job, o.by); console.log(`đã xác nhận: ${r.by}, ${r.at}`); }
  else if (cmd === 'gate') { const b = gateProblems(job); if (b.length) die(`CHƯA ĐƯỢC RENDER:\n- ${b.join('\n- ')}`); console.log('Giọng đọc đạt, được render.'); } else die(`không có lệnh ${cmd}`);
} catch (e) { die(e.message); }
