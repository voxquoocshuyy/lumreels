import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PASS, WEIGHTS, score, stale, validate, velocity } from './score.mjs';

const T = '2026-12-26T12:00:00Z', ago = (h) => new Date(new Date(T) - h * 3600e3).toISOString(), CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), 'cli.mjs');
const sig = (views, h) => ({ url: 'https://example.com/v', views, publishedAt: ago(h), checkedAt: T });
const good = (o = {}) => ({ evaluatedAt: T, signals: [sig(600000, 40), sig(240000, 33), sig(290000, 94)], latestDevelopment: { at: ago(20), url: 'https://example.com/n' }, sameAngle: { count: 0, how: 'tìm web' },
  judge: Object.fromEntries(['curiosity', 'clarity', 'relatable', 'plain'].map((k) => [k, { score: 4, why: 'lý do' }])), sources: [{ url: 'https://example.com/s', primary: true }],
  lines: ['AI của OpenAI tự làm đám cưới.', 'Chuyện có thật, nhưng thiếu một nhân vật.', ...Array(14).fill('Một câu kể chuyện ngắn gọn và dễ hiểu cho người xem.'), 'Theo bạn thì sao?', 'Bình luận số của bạn.'], ...o });

test('trọng số cộng đúng 100', () => assert.equal(Object.values(WEIGHTS).reduce((a, b) => a + b), 100));
test('chủ đề nóng, hook tốt thì đạt', () => { const r = score(good()); assert.ok(r.pass, JSON.stringify(r)); assert.ok(r.total >= PASS && r.total <= 100); });
test('cùng kịch bản nhưng để nguội thì điểm tụt', () => { const a = score(good()).total, b = score(good({ latestDevelopment: { at: ago(24 * 40), url: 'https://x.y' }, signals: [sig(3000, 900), sig(2000, 900), sig(1000, 900)] })); assert.ok(a - b.total >= 20); assert.equal(b.pass, false); assert.match(b.hard.join(), /nhu cầu/); });
test('chủ đề nóng không cứu được kịch bản nhạt', () => { const g = good(); for (const k in g.judge) g.judge[k].score = 2; g.lines = ['OpenAI vừa công bố báo cáo đầy đủ về nhóm AI agent chạy mô hình thử nghiệm EIM-1 tự tổ chức đám cưới.', 'Chúng làm thơ và viết nhạc.', 'Bạn nghĩ gì về chuyện này?', 'Theo dõi kênh.']; const r = score(g); assert.equal(r.pass, false); assert.match(r.hard.join(), /kịch bản yếu/); });
test('một video đột biến không kéo được điểm nhu cầu', () => { const r = score(good({ signals: [sig(5e6, 10), sig(30, 30), sig(10, 30)] })); assert.ok(r.parts.demand.points < 3); });
test('hook dài và nhạt bị chặn dù chủ đề nóng', () => { const g = good(); g.judge.curiosity.score = 1; g.judge.clarity.score = 2; g.lines[0] = 'Hôm nay mình sẽ chia sẻ với các bạn một vài thông tin khá thú vị liên quan tới lĩnh vực trí tuệ nhân tạo trong thời gian gần đây'; const r = score(g); assert.equal(r.pass, false); assert.match(r.hard.join(), /hook/); assert.equal(r.fix[0].part, 'hook'); });
test('lời phóng đại là lỗi cứng', () => { for (const x of ['Tốt hơn 10 lần', 'Bí mật này', 'Tin chấn động']) { const g = good(); g.lines[3] = x; assert.equal(score(g).pass, false, x); } });
test('nhiều video cùng góc thì mất điểm; không có câu hỏi, không bẻ lái thì mất điểm', () => {
  const a = score(good()).parts; assert.ok(score(good({ sameAngle: { count: 9, how: 'x' } })).parts.gap.points < a.gap.points);
  const g = good(); g.lines = g.lines.map((l) => l.replace('?', '.').replace('nhưng', 'và')); const b = score(g).parts; assert.ok(b.interact.points < a.interact.points); assert.ok(b.retention.points < a.retention.points);
});
test('thiếu bằng chứng thì từ chối chấm, không tự cho điểm', () => {
  for (const o of [{ signals: [] }, { signals: [sig(1, 1), sig(1, 1)] }, { sources: [{ url: 'https://a.b' }] }, { judge: {} }, { sameAngle: { count: 0 } }, { latestDevelopment: null }, { lines: [] }]) assert.throws(() => score(good(o)), /thiếu dữ liệu/, JSON.stringify(o));
  assert.match(validate(good({ signals: [1, 2, 3].map(() => ({ ...sig(1, 90), checkedAt: ago(60) })) })).join(), /48 giờ/);
});
test('kết quả quá hạn thì phải chấm lại', () => { assert.equal(stale(good(), new Date(T)), null); assert.match(stale(good(), new Date('2026-12-29T13:00:00Z')), /quá hạn/); assert.equal(stale(good({ evergreen: true }), new Date('2026-12-29T13:00:00Z')), null); });
test('velocity an toàn với dữ liệu lạ', () => { assert.equal(velocity({ views: 5, publishedAt: T, checkedAt: T }), 0); assert.equal(velocity({ views: 100, publishedAt: ago(10), checkedAt: T }), 10); });
test('CLI: gate thoát 1 khi quá hạn; youtube thiếu key thì báo, không cào trang', (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'viral-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); const f = path.join(d, 'b.json'); fs.writeFileSync(f, JSON.stringify({ ...good(), evaluatedAt: '2020-01-01T00:00:00Z' }));
  assert.equal(spawnSync(process.execPath, [CLI, 'gate', f]).status, 1); const env = { ...process.env }; delete env.YOUTUBE_API_KEY; const r = spawnSync(process.execPath, [CLI, 'youtube', 'abc'], { encoding: 'utf8', env }); assert.equal(r.status, 1); assert.match(r.stderr, /không cào/);
});
