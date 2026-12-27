import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { LIMIT, videoKbps } from './nen.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), run = (f, ...a) => spawnSync(process.execPath, [path.join(HERE, f), ...a], { encoding: 'utf8' });
const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'video-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };

test('nén: bitrate luôn cho file dưới giới hạn', () => {
  for (const s of [20, 48.1, 60]) { const k = videoKbps(s, 197); assert.ok(((k + 197) * 1000 * s) / 8 < LIMIT, String(s)); assert.ok(k > 1000, String(s)); }
});
test('nén: chặn khi giọng chưa được xác nhận, không tạo file', (t) => {
  const d = tmp(t), job = path.join(d, 'job'), out = path.join(d, 'ra'); fs.mkdirSync(path.join(job, 'scene'), { recursive: true }); fs.writeFileSync(path.join(job, 'out.mp4'), 'x');
  fs.writeFileSync(path.join(job, 'scene', 'audio.json'), JSON.stringify({ voice: { speaker: 'A', lines: [{ t: 0, text: 'Chào.' }] } }));
  const r = run('nen.mjs', job, out); assert.equal(r.status, 1); assert.match(r.stderr, /CHƯA ĐƯỢC ĐĂNG/); assert.equal(fs.existsSync(out), false);
});
test('ghép cảnh: nhãn kênh lấy từ file riêng, có tên mặc định, chữ lạ được thoát', (t) => {
  const d = tmp(t), w = (f, x) => fs.writeFileSync(path.join(d, f), typeof x === 'string' ? x : JSON.stringify(x)), brand = path.join(d, 'nhan.json');
  w('timeline.json', { S: [0], caps: [], lines: ['Chào.'], D: 5 }); w('voice-report.json', { speaker: 'A', lines: [{ text: 'Chào.' }] }); w('sfx.json', { music: 'chill', sfx: [] }); w('job.json', {}); w('scene.tpl.html', '__KIT__ __S__ __CAPS__ __D__');
  const go = () => { const r = spawnSync(process.execPath, [path.join(HERE, 'build.mjs'), d], { encoding: 'utf8', env: { ...process.env, KENH_FILE: brand } }); assert.equal(r.status, 0, r.stderr); return fs.readFileSync(path.join(d, 'scene', 'index.html'), 'utf8'); };
  assert.match(go(), /TÊN KÊNH/); w('nhan.json', { nhan: "A'B</script>" }); const h = go(); assert.doesNotMatch(h, /__NHAN__|<\/script>/); assert.match(h, /A'B/);
});
