// Test M6 Performance: parse CSV, nhập (idempotent), analyze, recommend. Dữ liệu FIXTURE trong test/fixtures + thư mục tạm.
import { test } from 'node:test';
import { bestMs } from './helpers/timing.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseMetricsCsv, CsvLimitError, MAX_CSV_BYTES, MAX_CSV_ROWS } from '../src/performance/csv.mjs';
import { importMetricsCsv, submitMetric } from '../src/performance/import.mjs';
import { analyze } from '../src/performance/analyze.mjs';
import { recommend } from '../src/performance/recommend.mjs';
import { hasOverclaim } from '../src/scoring/components.mjs';
import { createRepos } from '../src/storage/repos.mjs';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const HDR = 'publicationId,platform,capturedAt,views,reach,avgWatchTimeS,retention,completionRate,likes,comments,shares,saves,followersGained';
const row = (o = {}) => {
  const d = { publicationId: 'p1', platform: 'youtube_shorts', capturedAt: '2026-12-01T00:00:00Z', views: '100', reach: '80', avgWatchTimeS: '5.5', retention: '0.4', completionRate: '0.3', likes: '1', comments: '2', shares: '3', saves: '4', followersGained: '5', ...o };
  return Object.values(d).join(',');
};
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'trendmind-perf-'));

// ---------- parse ----------
test('fixture metrics.csv: BOM, "giá, rẻ", tiếng Việt, ô trống -> null, views=abc và nền tảng lạ vào errors có số dòng', () => {
  const r = parseMetricsCsv(fs.readFileSync(path.join(FIX, 'metrics.csv'), 'utf8'));
  assert.equal(r.rows.length, 4);
  assert.deepEqual(r.errors.map((e) => e.line), [4, 5]);
  assert.match(r.errors[0].message, /views/);
  assert.match(r.errors[1].message, /platform|nền tảng/i);
  const fb = r.rows[1];
  assert.equal(fb.publicationId, 'pub_demo_2');
  assert.equal(fb.reach, null); // ô trống -> null, không phải 0
  assert.equal(fb.retention, 0.38); // 38 -> 38%
  assert.equal(fb.completionRate, 0.25);
  assert.equal(r.rows[0].retention, 0.45); // '45%'
  assert.equal(r.rows[0].source, 'csv');
  assert.equal(r.rows[0].capturedAt, '2026-12-01T00:00:00.000Z');
  assert.equal(r.rows[1].capturedAt, '2026-12-01T00:00:00.000Z'); // ngày trần -> 00:00Z
  assert.equal(r.rows[2].publicationId, 'pub_demo_2'); // dòng 6-7: ô có xuống dòng, vẫn đúng 14 cột
  assert.equal(r.rows[2].views, 950);
  assert.ok(r.warnings.some((w) => /notes/.test(w.message)), 'cột lạ "notes" bị bỏ qua có cảnh báo');
  assert.equal(r.rows[3].views, 640);
});

test('cột lạ bị bỏ qua; "giá, rẻ" trong ngoặc kép không làm lệch cột', () => {
  const r = parseMetricsCsv(`${HDR},ghi chú\n${row()},"giá, rẻ"\n`);
  assert.equal(r.errors.length, 0);
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].followersGained, 5);
  assert.equal('ghi chú' in r.rows[0], false);
  assert.equal(r.warnings.length, 1);
});

test('LF / CR / CRLF và dòng trống; không có xuống dòng cuối', () => {
  for (const nl of ['\n', '\r', '\r\n']) {
    const r = parseMetricsCsv([HDR, row(), '', row({ capturedAt: '2026-12-02' })].join(nl));
    assert.equal(r.errors.length, 0, JSON.stringify(r.errors));
    assert.equal(r.rows.length, 2);
  }
});

test('xuống dòng trong ô có nháy: số dòng sau đó vẫn đúng (vật lý)', () => {
  const r = parseMetricsCsv(`${HDR},n\n${row()},"a\nb\r\nc"\n${row({ views: 'x' })},z\n`);
  assert.equal(r.rows.length, 1);
  assert.deepEqual(r.errors.map((e) => e.line), [5]); // header 1, record 2-4, record lỗi ở dòng 5
});

test('thiếu cột bắt buộc -> MỘT lỗi ở dòng 1; tên cột không phân biệt hoa/thường/khoảng trắng, thứ tự tuỳ ý', () => {
  const miss = parseMetricsCsv('publicationId,platform\np1,youtube_shorts\n');
  assert.equal(miss.rows.length, 0);
  assert.equal(miss.errors.length, 1);
  assert.equal(miss.errors[0].line, 1);
  const flex = parseMetricsCsv('Followers Gained, saves ,SHARES,comments,Likes,Completion_Rate,retention,avg-watch-time-s,reach,views,Captured At,PLATFORM,Publication ID\n5,4,3,2,1,0.3,0.4,5,80,100,2026-12-01,youtube_shorts,p1\n');
  assert.equal(flex.errors.length, 0, JSON.stringify(flex.errors));
  assert.equal(flex.rows[0].views, 100);
  assert.equal(flex.rows[0].publicationId, 'p1');
  assert.equal(parseMetricsCsv('').errors[0].line, 1);
});

test('số chặt chẽ: abc, 1e999, NaN, Infinity, 1,234 (ngăn cách nghìn), âm, thập phân ở đếm -> lỗi; followersGained âm được', () => {
  for (const [col, bad] of [['views', 'abc'], ['views', '1e999'], ['views', 'NaN'], ['views', 'Infinity'], ['views', '-5'], ['views', '1.5'], ['reach', '"1,234"'], ['views', '1_000'],
    ['avgWatchTimeS', '-1'], ['avgWatchTimeS', '1e3'], ['retention', '101'], ['retention', '-0.1'], ['completionRate', 'abc'], ['likes', '0x10']]) {
    const r = parseMetricsCsv(`${HDR}\n${row({ [col]: bad })}\n`);
    assert.equal(r.rows.length, 0, `${col}=${bad}`);
    assert.equal(r.errors.length >= 1, true, `${col}=${bad}`);
    assert.equal(r.errors[0].line, 2);
  }
  const ok = parseMetricsCsv(`${HDR}\n${row({ followersGained: '-4' })}\n`);
  assert.equal(ok.rows[0].followersGained, -4);
});

test('phần trăm: 0-1 giữ nguyên, >1 chia 100, có % chia 100, >100 từ chối', () => {
  const get = (retention, completionRate) => parseMetricsCsv(`${HDR}\n${row({ retention, completionRate })}\n`).rows[0];
  assert.equal(get('0.5', '50').completionRate, 0.5);
  assert.equal(get('0.5', '50').retention, 0.5);
  assert.equal(get('45%', '1').retention, 0.45);
  assert.equal(get('45%', '1').completionRate, 1);
  assert.equal(get('1%', '0').retention, 0.01);
  assert.equal(get('100', '100%').retention, 1);
  assert.equal(parseMetricsCsv(`${HDR}\n${row({ retention: '100.5' })}\n`).rows.length, 0);
  assert.equal(parseMetricsCsv(`${HDR}\n${row({ completionRate: '150%' })}\n`).rows.length, 0);
});

test('capturedAt phải là ISO; nền tảng lạ -> lỗi có số dòng; dòng lỗi không chặn dòng tốt', () => {
  const r = parseMetricsCsv([HDR, row({ capturedAt: '12/01/2026' }), row({ platform: 'tiktok' }), row({ capturedAt: '2026-02-30' }), row({ capturedAt: '2026-12-03T10:00:00+07:00' }), row({ publicationId: '' })].join('\n'));
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].capturedAt, '2026-12-03T03:00:00.000Z');
  assert.deepEqual(r.errors.map((e) => e.line), [2, 3, 4, 6]);
});

test('số cột không khớp header -> lỗi dòng đó, dòng khác vẫn nhận', () => {
  const r = parseMetricsCsv([HDR, `${row()},extra`, row({ capturedAt: '2026-12-02' }), 'p1,youtube_shorts'].join('\n'));
  assert.equal(r.rows.length, 1);
  assert.deepEqual(r.errors.map((e) => e.line), [2, 4]);
});

test('nháy chưa đóng ở cuối file -> lỗi; ký tự lạ sau nháy đóng -> lỗi dòng đó', () => {
  const a = parseMetricsCsv(`${HDR}\n${row()}\n"p9,youtube_shorts\n`);
  assert.equal(a.rows.length, 1);
  assert.equal(a.errors.at(-1).line, 3);
  const b = parseMetricsCsv(`${HDR}\n"p1"x,youtube_shorts,2026-12-01,1,1,1,0.1,0.1,1,1,1,1,1\n${row()}\n`);
  assert.equal(b.rows.length, 1);
  assert.equal(b.errors[0].line, 2);
});

test('Unicode NFC: id/ô dạng NFD được chuẩn hoá về NFC', () => {
  const nfd = 'Việt'.normalize('NFD');
  const r = parseMetricsCsv(`${HDR}\n${row({ publicationId: nfd })}\n`);
  assert.equal(r.rows[0].publicationId, 'Việt'.normalize('NFC'));
  assert.notEqual(nfd, r.rows[0].publicationId);
});

test('input thù địch 1MB: thời gian tuyến tính (<1s), không treo', () => {
  const inputs = ['"'.repeat(1024 * 1024), `${HDR}\n` + '"'.repeat(1024 * 1024 - HDR.length - 1), `${HDR}\n` + ',"'.repeat(500 * 1024), `${HDR}\n` + '"a""'.repeat(256 * 1024), `${HDR}\n` + '\r'.repeat(1024 * 1024 - HDR.length - 1), `${HDR}\n` + '0'.repeat(1024 * 1024 - HDR.length - 1)];
  for (const s of inputs) {
    const ms = bestMs(() => parseMetricsCsv(s));
    assert.ok(ms < 1000, `mất ${ms}ms`);
  }
});

test('giới hạn: > MAX_CSV_BYTES và > MAX_CSV_ROWS ném CsvLimitError có code', () => {
  assert.equal(MAX_CSV_BYTES, 5 * 1024 * 1024);
  assert.equal(MAX_CSV_ROWS, 50000);
  assert.throws(() => parseMetricsCsv('a'.repeat(MAX_CSV_BYTES + 1)), (e) => e instanceof CsvLimitError && e.code === 'too_large');
  const many = `${HDR}\n${`${row()}\n`.repeat(MAX_CSV_ROWS + 1)}`;
  assert.throws(() => parseMetricsCsv(many), (e) => e instanceof CsvLimitError && e.code === 'too_many_rows');
  const exactly = `${HDR}\n${`${row()}\n`.repeat(MAX_CSV_ROWS)}`;
  assert.equal(parseMetricsCsv(exactly).rows.length, MAX_CSV_ROWS);
});

test('giá trị kiểu công thức (=, +, @) ở ô chữ chỉ là văn bản; ở ô số bị từ chối', () => {
  const r = parseMetricsCsv(`${HDR}\n${row({ publicationId: '=1+1' })}\n${row({ views: '=1+1' })}\n${row({ views: '@SUM(A1)' })}\n`);
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].publicationId, '=1+1'); // giữ nguyên là chuỗi, không bao giờ được chèn vào HTML
  assert.equal(r.errors.length, 2);
});

// ---------- nhập (idempotent, conflict) ----------
async function seededRepos() {
  const repos = await createRepos(tmp());
  await repos.publications.upsert({ id: 'p1', scriptId: 's1', platform: 'youtube_shorts', publishedAt: '2026-11-30T00:00:00.000Z', durationS: 30 });
  await repos.publications.upsert({ id: 'p2', scriptId: 's2', platform: 'facebook_reels', publishedAt: '2026-11-30T00:00:00.000Z', durationS: 45 });
  return repos;
}

test('nhập CSV: idempotent (nhập lại = 0 dòng mới, báo trùng), cùng khoá khác giá trị = conflict, không ghi đè', async () => {
  const repos = await seededRepos();
  const csv = [HDR, row({ publicationId: 'p1' }), row({ publicationId: 'p2', platform: 'facebook_reels' })].join('\n');
  const a = await importMetricsCsv(repos, csv);
  assert.deepEqual([a.imported, a.skipped, a.errors.length], [2, 0, 0]);
  const b = await importMetricsCsv(repos, csv);
  assert.deepEqual([b.imported, b.skipped, b.errors.length], [0, 2, 0]);
  assert.equal(repos.metrics.list().length, 2);
  const c = await importMetricsCsv(repos, [HDR, row({ publicationId: 'p1', views: '999' })].join('\n'));
  assert.equal(c.imported, 0);
  assert.equal(c.errors.length, 1);
  assert.equal(c.errors[0].code, 'conflict');
  assert.equal(c.errors[0].line, 2);
  assert.equal(repos.metrics.list({ publicationId: 'p1' })[0].views, 100); // không bị ghi đè
  // trùng ngay trong cùng file
  const d = await importMetricsCsv(repos, [HDR, row({ publicationId: 'p1', capturedAt: '2026-12-09' }), row({ publicationId: 'p1', capturedAt: '2026-12-09' }), row({ publicationId: 'p1', capturedAt: '2026-12-09', views: '5' })].join('\n'));
  assert.deepEqual([d.imported, d.skipped, d.errors.map((e) => e.code)], [1, 1, ['conflict']]);
});

test('nhập CSV: unknown_publication và platform_mismatch là lỗi theo dòng, dòng khác vẫn nhập', async () => {
  const repos = await seededRepos();
  const r = await importMetricsCsv(repos, [HDR, row({ publicationId: 'nope' }), row({ publicationId: 'p1', platform: 'facebook_reels' }), row({ publicationId: 'p1' }), row({ views: 'abc' })].join('\n'));
  assert.equal(r.imported, 1);
  assert.deepEqual(r.errors.map((e) => [e.line, e.code]), [[5, 'invalid_row'], [2, 'unknown_publication'], [3, 'platform_mismatch']].sort((x, y) => x[0] - y[0]));
});

test('nhập fixture metrics.csv qua publications tương ứng: lỗi parse + lỗi theo dòng gộp, sắp theo dòng', async () => {
  const repos = await createRepos(tmp());
  await repos.publications.upsert({ id: 'pub_demo_1', scriptId: 's', platform: 'youtube_shorts', durationS: 30, demo: true });
  await repos.publications.upsert({ id: 'pub_demo_2', scriptId: 's', platform: 'facebook_reels', durationS: 45, demo: true });
  const r = await importMetricsCsv(repos, fs.readFileSync(path.join(FIX, 'metrics.csv'), 'utf8'));
  assert.equal(r.imported, 3); // dòng 2, 3, 6; dòng 8 -> pub_demo_3 không tồn tại
  assert.deepEqual(r.errors.map((e) => [e.line, e.code]), [[4, 'invalid_row'], [5, 'invalid_row'], [8, 'unknown_publication']]);
  assert.equal(r.warnings.length, 1);
});

test('nhập tay (submitMetric): cùng schema + validate + dedupe', async () => {
  const repos = await seededRepos();
  const raw = { publicationId: 'p1', platform: 'youtube_shorts', capturedAt: '2026-12-05', views: 10, retention: 40, completionRate: null };
  const a = await submitMetric(repos, raw);
  assert.equal(a.status, 'added');
  assert.equal(a.metric.source, 'manual');
  assert.equal(a.metric.retention, 0.4);
  assert.equal(a.metric.completionRate, null);
  assert.equal(a.metric.reach, null);
  assert.equal((await submitMetric(repos, raw)).status, 'duplicate');
  await assert.rejects(submitMetric(repos, { ...raw, views: 11 }), (e) => e.code === 'conflict');
  await assert.rejects(submitMetric(repos, { ...raw, views: -1 }), (e) => e.code === 'invalid');
  await assert.rejects(submitMetric(repos, { ...raw, publicationId: 'zz' }), (e) => e.code === 'unknown_publication');
  await assert.rejects(submitMetric(repos, { ...raw, platform: 'facebook_reels' }), (e) => e.code === 'platform_mismatch');
  assert.equal(repos.metrics.list().length, 1);
});

// ---------- analyze ----------
const AF = JSON.parse(fs.readFileSync(path.join(FIX, 'analytics-fixture.json'), 'utf8'));
const metricsOf = (xs) => xs.map((m) => ({ schemaVersion: 1, source: 'csv', views: null, reach: null, avgWatchTimeS: null, retention: null, completionRate: null, likes: null, comments: null, shares: null, saves: null, followersGained: null, ...m }));
const run = (over = {}, opts = {}) => analyze(over.metrics ?? metricsOf(AF.metrics), over.publications ?? AF.publications, over.scripts ?? AF.scripts, { minSample: 5, topics: AF.topics, ideas: AF.ideas, ...opts });
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-4, `${msg ?? ''} ${a} != ${b}`);
function deepFinite(v, p = '$') {
  if (typeof v === 'number') assert.ok(Number.isFinite(v), `${p} không hữu hạn`);
  else if (Array.isArray(v)) v.forEach((x, i) => deepFinite(x, `${p}[${i}]`));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) deepFinite(x, `${p}.${k}`);
}

test('analyze 0 dòng: báo cáo rỗng, no_data, không NaN', () => {
  const r = analyze([], [], [], { minSample: 5 });
  assert.deepEqual(r.warnings, ['no_data']);
  assert.equal(r.sampleSize, 0);
  assert.equal(r.bestDuration, null);
  assert.deepEqual([r.topTopics, r.topHooks, r.topAngles, r.platformDiff], [[], [], [], []]);
  assert.equal(r.demo, false);
  assert.ok(!/NaN|Infinity/.test(JSON.stringify(r)));
  deepFinite(r);
  assert.deepEqual(recommend(r), []);
});

test('analyze fixture: dùng dòng MỚI NHẤT mỗi publication; bestDuration = nhóm completion TB cao nhất (tính tay: 45)', () => {
  const r = run();
  assert.equal(r.sampleSize, 7);
  assert.equal(r.warnings.includes('insufficient_data'), false);
  assert.equal(r.bestDuration, 45);
  const g = Object.fromEntries(r.durationGroups.map((x) => [x.durationS, x]));
  near(g[30].meanCompletionRate, 0.5); // p1 mới nhất 0.4 (dòng cũ 0.9 bị bỏ), p2 0.6
  near(g[45].meanCompletionRate, 0.75);
  near(g[60].meanCompletionRate, 0.4); // p7 null bị bỏ qua, không coi là 0 (nếu coi là 0 sẽ ra 0.267)
  assert.equal(g[60].basedOnN, 2);
  assert.equal(g[30].basedOnN, 2);
});

test('analyze fixture: topTopics/topAngles/topHooks xếp theo composite = TB(retention, completionRate) có sẵn; bỏ qua null', () => {
  const r = run();
  // composite: p1 .45, p2 .60, p3 .625, p4 .725, p5 .45, p6 .30, p7 null
  assert.deepEqual(r.topTopics.map((t) => t.key), ['t2', 't1', 't3']);
  near(r.topTopics[0].score, 0.675); near(r.topTopics[1].score, 0.5); near(r.topTopics[2].score, 0.3);
  assert.equal(r.topTopics[0].label, 'Chủ đề hai');
  assert.equal(r.topTopics[2].basedOnN, 1); // p7 không có điểm
  // góc: i3 = p3,p4 -> .675; i2 = p2,p6 -> .45; i1 = p1,p5 -> .45 (p7 null)
  assert.equal(r.topAngles[0].label, 'Góc C');
  near(r.topAngles[0].score, 0.675);
  assert.deepEqual(r.topHooks.slice(0, 3).map((x) => x.hook), ['Hook s4', 'Hook s3', 'Hook s2']);
  assert.ok(r.topHooks.every((x) => x.basedOnN >= 1));
  deepFinite(r);
  assert.ok(!/NaN|Infinity|null%/.test(JSON.stringify(r)));
});

test('analyze fixture: platformDiff TB views/retention/completion và số mẫu; bỏ qua null', () => {
  const r = run();
  const p = Object.fromEntries(r.platformDiff.map((x) => [x.platform, x]));
  assert.equal(p.youtube_shorts.n, 5);
  near(p.youtube_shorts.meanViews, (1000 + 2000 + 3000 + 4000 + 500) / 5);
  near(p.youtube_shorts.meanCompletionRate, (0.4 + 0.6 + 0.7 + 0.8) / 4); // p7 null bỏ qua
  near(p.youtube_shorts.meanRetention, (0.5 + 0.6 + 0.55 + 0.65) / 4);
  near(p.facebook_reels.meanViews, 1500);
  near(p.instagram_reels.meanCompletionRate, 0.3);
  assert.equal(p.instagram_reels.n, 1);
});

test('analyze: nền tảng không có dữ liệu giá trị -> null chứ không NaN; không chia cho 0', () => {
  const r = analyze(metricsOf([{ publicationId: 'p1', platform: 'youtube_shorts', capturedAt: '2026-12-05T00:00:00.000Z' }]), AF.publications, AF.scripts, { minSample: 1, topics: AF.topics, ideas: AF.ideas });
  assert.equal(r.sampleSize, 1);
  assert.equal(r.platformDiff[0].meanViews, null);
  assert.equal(r.bestDuration, null);
  assert.ok(r.warnings.includes('no_duration_group'));
  assert.ok(!/NaN|Infinity/.test(JSON.stringify(r)));
  deepFinite(r);
});

test('analyze: 3 dòng (< minSample) -> insufficient_data, nhóm mang basedOnN, recommend không có khuyến nghị mạnh', () => {
  const r = run({ metrics: metricsOf(AF.metrics).filter((m) => ['p2', 'p3', 'p4'].includes(m.publicationId)) });
  assert.equal(r.sampleSize, 3);
  assert.ok(r.warnings.includes('insufficient_data'));
  assert.ok(r.topTopics.every((t) => Number.isInteger(t.basedOnN) && t.basedOnN >= 1));
  const recs = recommend(r);
  assert.equal(recs.length, 1);
  assert.equal(recs[0].id, 'insufficient_data');
  assert.equal(recs[0].strength, 'weak');
  assert.equal(recs[0].basedOnN, 3);
  assert.match(recs[0].text, /3/);
  assert.ok(!hasOverclaim(recs[0].text));
});

test('analyze: metric của publication không tồn tại / sai platform bị bỏ khỏi báo cáo và cảnh báo orphan_metrics', () => {
  const ms = [...metricsOf(AF.metrics), ...metricsOf([{ publicationId: 'zz', platform: 'youtube_shorts', capturedAt: '2026-12-06T00:00:00.000Z', views: 1 }, { publicationId: 'p1', platform: 'facebook_reels', capturedAt: '2026-12-06T00:00:00.000Z', views: 1 }])];
  const r = run({ metrics: ms });
  assert.equal(r.sampleSize, 7);
  assert.ok(r.warnings.includes('orphan_metrics'));
});

test('analyze: lan truyền demo (tất cả demo -> demo:true; lẫn -> includes_demo)', () => {
  const allDemo = run({ publications: AF.publications.map((p) => ({ ...p, demo: true })) });
  assert.equal(allDemo.demo, true);
  assert.ok(!allDemo.warnings.includes('includes_demo'));
  const mixed = run({ publications: AF.publications.map((p, i) => (i === 0 ? { ...p, demo: true } : p)) });
  assert.equal(mixed.demo, false);
  assert.ok(mixed.warnings.includes('includes_demo'));
  assert.equal(run().demo, false);
});

test('analyze: nhóm thời lượng hoà điểm -> null + duration_tie; nhóm < 2 bài không đủ điều kiện', () => {
  const pubs = [{ id: 'a', scriptId: 's1', platform: 'youtube_shorts', durationS: 30 }, { id: 'b', scriptId: 's2', platform: 'youtube_shorts', durationS: 30 }, { id: 'c', scriptId: 's3', platform: 'youtube_shorts', durationS: 45 }, { id: 'd', scriptId: 's4', platform: 'youtube_shorts', durationS: 45 }, { id: 'e', scriptId: 's5', platform: 'youtube_shorts', durationS: 60 }];
  const mk = (id, c) => ({ publicationId: id, platform: 'youtube_shorts', capturedAt: '2026-12-05T00:00:00.000Z', completionRate: c });
  const tie = analyze(metricsOf([mk('a', 0.5), mk('b', 0.5), mk('c', 0.5), mk('d', 0.5), mk('e', 0.99)]), pubs, AF.scripts, { minSample: 1 });
  assert.equal(tie.bestDuration, null);
  assert.ok(tie.warnings.includes('duration_tie'));
  const lone = analyze(metricsOf([mk('a', 0.5), mk('b', 0.5), mk('c', 0.7), mk('d', 0.7), mk('e', 0.99)]), pubs, AF.scripts, { minSample: 1 });
  assert.equal(lone.bestDuration, 45); // nhóm 60s chỉ có 1 bài -> không đủ điều kiện dù điểm cao nhất
});

// ---------- recommend ----------
test('recommend: văn bản tiếng Việt, hedge, chỉ yếu/vừa, qua hasOverclaim, có caveat và basedOnN; không có số lạ', () => {
  const r = run();
  const recs = recommend(r);
  assert.ok(recs.length >= 2);
  const allowed = new Set(['7', '2', '3', '4', '5', '6', '30', '45', '60', '1']);
  for (const x of recs) {
    assert.ok(['weak', 'moderate'].includes(x.strength), x.strength);
    assert.ok(x.id && x.caveat && Number.isInteger(x.basedOnN));
    assert.ok(!hasOverclaim(x.text), x.text);
    assert.ok(!hasOverclaim(x.caveat), x.caveat);
    assert.match(x.text, /có thể|dữ liệu mới có/i);
    for (const n of x.text.match(/\d+(?:[.,]\d+)?/g) ?? []) assert.ok(allowed.has(n) || [r.sampleSize, r.bestDuration, ...r.topTopics.map((t) => t.basedOnN), ...r.topAngles.map((t) => t.basedOnN), ...r.durationGroups.map((g) => g.basedOnN)].includes(Number(n)), `số lạ ${n} trong: ${x.text}`);
    assert.ok(!/nguyên nhân là|chắc chắn|đảm bảo|nhất định/i.test(x.text));
  }
  assert.ok(recs.some((x) => /45/.test(x.text)));
});

test('recommend: nhãn dữ liệu chứa từ tuyệt đối không lọt vào khuyến nghị', () => {
  const r = run({}, { topics: AF.topics.map((t) => (t.id === 't2' ? { ...t, title: 'Chắc chắn thành công 100% chắc chắn' } : t)) });
  for (const x of recommend(r)) assert.ok(!hasOverclaim(x.text), x.text);
});

test('recommend: không bao giờ trả khuyến nghị mạnh, kể cả mẫu lớn', () => {
  const pubs = []; const ms = []; const scripts = [];
  for (let i = 0; i < 40; i++) {
    pubs.push({ id: `q${i}`, scriptId: `r${i}`, platform: 'youtube_shorts', durationS: [30, 45, 60][i % 3] });
    scripts.push({ id: `r${i}`, topicId: `t${i % 4}`, hook3s: `h${i}` });
    ms.push({ publicationId: `q${i}`, platform: 'youtube_shorts', capturedAt: '2026-12-05T00:00:00.000Z', views: 100 + i, retention: (i % 10) / 10, completionRate: (i % 7) / 7 });
  }
  const r = analyze(metricsOf(ms), pubs, scripts, { minSample: 5 });
  const recs = recommend(r);
  assert.ok(recs.length > 0);
  assert.ok(recs.every((x) => x.strength === 'weak' || x.strength === 'moderate'));
  assert.ok(recs.every((x) => !hasOverclaim(x.text)));
});

// ---------- CLI ----------
import { spawnSync } from 'node:child_process';
const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'cli.mjs');
const cli = (dir, ...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: { ...process.env, TRENDMIND_DATA_DIR: dir } });

test('CLI metrics import: in imported/skipped/errors có số dòng, thoát != 0 khi có lỗi, idempotent; publications liệt kê', async () => {
  const dir = tmp();
  const repos = await createRepos(dir);
  await repos.publications.upsert({ id: 'pub_demo_1', scriptId: 's', platform: 'youtube_shorts', durationS: 30, demo: true });
  await repos.publications.upsert({ id: 'pub_demo_2', scriptId: 's', platform: 'facebook_reels', durationS: 45, demo: true });
  const f = path.join(FIX, 'metrics.csv');
  const a = cli(dir, 'metrics', 'import', f);
  assert.equal(a.status, 1);
  assert.match(a.stdout, /Nhập 3 dòng, bỏ qua 0 dòng trùng, 3 lỗi/);
  assert.match(a.stderr, /dòng 4 \[invalid_row\]/);
  assert.match(a.stderr, /dòng 8 \[unknown_publication\]/);
  const b = cli(dir, 'metrics', 'import', f);
  assert.match(b.stdout, /Nhập 0 dòng, bỏ qua 3 dòng trùng/);
  const clean = path.join(dir, 'clean.csv');
  fs.writeFileSync(clean, `${HDR}\n${row({ publicationId: 'pub_demo_1', capturedAt: '2026-12-20' })}\n`);
  const c = cli(dir, 'metrics', 'import', clean);
  assert.equal(c.status, 0, c.stderr);
  const bad = cli(dir, 'metrics', 'import', path.join(dir, 'nope.csv'));
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /Không đọc được file/);
  const big = path.join(dir, 'big.csv'); fs.writeFileSync(big, 'a'.repeat(MAX_CSV_BYTES + 1));
  assert.match(cli(dir, 'metrics', 'import', big).stderr, /quá lớn/);
  const p = cli(dir, 'publications');
  assert.equal(p.status, 0);
  assert.match(p.stdout, /pub_demo_1 .*\[DEMO\]/);
  assert.equal(cli(dir, 'metrics').status, 1);
});
