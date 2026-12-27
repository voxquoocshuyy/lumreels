#!/usr/bin/env node
// Ghép cảnh từ mẫu: node tools/video/build.mjs <job>
// Đọc <job>/scene.tpl.html (có __KIT__, __S__, __CAPS__, __D__), <job>/timeline.json, <job>/sfx.json, <job>/voice-report.json
// Ghi <job>/scene/index.html và <job>/scene/audio.json. sfx.json: { "music": "<style>", "sfx": [[câu, lệch giây, "tên", gain?], ...] }
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const HERE = path.dirname(fileURLToPath(import.meta.url)), arg = process.argv[2];
const job = path.resolve(fs.existsSync(arg) ? arg : path.join(HERE, '..', '..', 'jobs', arg)), rd = (f) => JSON.parse(fs.readFileSync(path.join(job, f), 'utf8'));
const tl = rd('timeline.json'), rep = rd('voice-report.json'), fx = rd('sfx.json');
if (tl.S.length !== rep.lines.length || tl.lines.some((t, i) => t !== rep.lines[i].text)) throw new Error('timeline.json cũ hơn giọng đọc: chạy lại timeline.py');
let h = fs.readFileSync(path.join(job, 'scene.tpl.html'), 'utf8');
for (const k of ['__KIT__', '__S__', '__CAPS__', '__D__']) if (!h.includes(k)) throw new Error(`scene.tpl.html thiếu ${k}`);
// tên kênh nằm trong file riêng, không đưa vào git
const kf = process.env.KENH_FILE || path.join(HERE, '..', '..', 'docs', 'trendmind', 'kenh', 'nhan.json'), nhan = fs.existsSync(kf) ? JSON.parse(fs.readFileSync(kf, 'utf8')).nhan : 'TÊN KÊNH';
h = h.replace('__KIT__', () => fs.readFileSync(path.join(HERE, 'kit.js'), 'utf8').replace('__NHAN__', () => JSON.stringify(nhan).replaceAll('<', '\\u003c'))).replaceAll('__D__', () => String(tl.D)).replace('__S__', () => JSON.stringify(tl.S)).replace('__CAPS__', () => JSON.stringify(tl.caps));
fs.mkdirSync(path.join(job, 'scene'), { recursive: true }); fs.writeFileSync(path.join(job, 'scene', 'index.html'), h);
const sfx = fx.sfx.map(([i, d, name, gain = -11]) => { const t = Math.max(0, tl.S[i] + d); return { t: Number(t.toFixed(2)), name, gain: tl.S.some((a) => t - a > -0.3 && t - a <= 0.35) ? gain - 7 : gain }; }).filter((x) => x.t < tl.D - 0.5).sort((a, b) => a.t - b.t);
const lines = rep.lines.map((l, i) => ({ t: tl.S[i], text: l.text, ...(l.say ? { say: l.say } : {}) }));
fs.writeFileSync(path.join(job, 'scene', 'audio.json'), JSON.stringify({ music: { style: fx.music, gain: -25 }, sfx, voice: { speaker: rep.speaker, engine: 'vieneu', lines } }, null, 1));
const jf = path.join(job, 'job.json'), jb = JSON.parse(fs.readFileSync(jf, 'utf8')); if (jb.durationS !== tl.D) fs.writeFileSync(jf, JSON.stringify({ ...jb, durationS: tl.D }, null, 2));
console.log(`cảnh ${(h.length / 1024).toFixed(0)} KB, ${sfx.length} tiếng động, ${lines.length} câu`);
