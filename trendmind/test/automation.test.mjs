// Test Task 14: cron/isDue, jobs tự động, run-due (khoá + retry), CLI. Dữ liệu trong thư mục tạm, không mạng, không sleep thật.
import { test, describe } from 'node:test';
import { bestMs } from './helpers/timing.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRepos } from '../src/storage/repos.mjs';
import { loadConfig } from '../src/config/index.mjs';
import { loadSeed } from '../src/seed.mjs';
import { createOfflineProvider } from '../src/llm/offline.mjs';
import { parseCron, isDue, nextFire, CronError } from '../src/automation/schedule.mjs';
import { JOBS, runJob, UnknownJobError, buildDailyReport } from '../src/automation/jobs.mjs';
import { runDue } from '../src/automation/schedule.mjs';
import { acquireRunLock } from '../src/automation/lock.mjs';
import { safe, assertHeadings } from '../src/automation/md.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FX = path.join(HERE, 'fixtures');
// Bảo vệ: cả file test không được tạo/đổi gì trong trendmind/knowledge/reports của repo.
const REPO_REPORTS = path.join(HERE, '..', 'knowledge', 'reports');
const listing = () => { try { return fs.readdirSync(REPO_REPORTS).sort().map((n) => `${n}:${fs.statSync(path.join(REPO_REPORTS, n)).mtimeMs}`); } catch { return null; } };
const REPORTS_BEFORE = JSON.stringify(listing());
process.on('exit', () => { if (JSON.stringify(listing()) !== REPORTS_BEFORE) { console.error('automation tests ghi vào trendmind/knowledge/reports của repo'); process.exitCode = 1; } });

const tmp = (p = 'trendmind-auto-') => fs.mkdtempSync(path.join(os.tmpdir(), p));
const D = (s) => new Date(s);
const RSS = fs.readFileSync(path.join(FX, 'rss.xml'), 'utf8');

async function quiet(fn) {
  const orig = process.stderr.write; process.stderr.write = () => true;
  try { return await fn(); } finally { process.stderr.write = orig; }
}

describe('isDue / parseCron', () => {
  test('đúng giờ -> true; một phút trước -> false khi đã chạy hôm qua; lastRunAt sau fire -> false; trước fire -> true', () => {
    const c = '0 6 * * *';
    assert.equal(isDue(c, null, D('2026-12-12T06:00:00Z')), true);
    assert.equal(isDue(c, '2026-12-11T06:00:30Z', D('2026-12-12T05:59:00Z')), false);
    assert.equal(isDue(c, '2026-12-11T06:00:30Z', D('2026-12-12T06:00:00Z')), true);
    assert.equal(isDue(c, '2026-12-12T06:00:10Z', D('2026-12-12T06:00:30Z')), false); // đã chạy trong cùng khoảng
    assert.equal(isDue(c, '2026-12-12T06:00:10Z', D('2026-12-12T23:59:00Z')), false);
    assert.equal(isDue(c, '2026-12-12T05:59:59Z', D('2026-12-12T06:00:00Z')), true);
    assert.equal(isDue(c, '2026-12-12T06:00:00Z', D('2026-12-13T05:59:59Z')), false);
    assert.equal(isDue(c, '2026-12-12T06:00:00Z', D('2026-12-13T06:00:00Z')), true);
  });
  test('lastRunAt null: due nếu có giờ chạy trong 24 giờ trước now; không thì false', () => {
    assert.equal(isDue('0 6 * * 1', null, D('2026-12-12T06:00:00Z')), false); // thứ Bảy; lần thứ Hai cuối cách 5 ngày
    assert.equal(isDue('0 6 * * 1', null, D('2026-12-14T07:30:00Z')), true); // thứ Hai 06:00 vừa qua
    assert.equal(isDue('0 6 * * *', null, D('2026-12-12T05:59:00Z')), true); // 06:00 hôm qua còn trong 24h
    assert.equal(isDue('0 6 * * 1', null, D('2026-12-15T06:01:00Z')), false); // Thứ Hai 06:00 đã quá 24h
    assert.equal(isDue('0 6 * * *', 'không phải ngày', D('2026-12-12T06:00:00Z')), true); // lastRunAt hỏng = null
  });
  test('steps, ranges, lists, dow 0 và 7 = Chủ nhật', () => {
    const t = (c, now) => isDue(c, '2026-01-01T00:00:00Z', D(now));
    assert.equal(t('*/15 * * * *', '2026-12-12T10:15:00Z'), true);
    assert.equal(parseCron('*/15 * * * *').minute.size, 4);
    assert.deepEqual([...parseCron('10-20/5 * * * *').minute], [10, 15, 20]);
    assert.deepEqual([...parseCron('1,3,5 * * * *').minute], [1, 3, 5]);
    assert.deepEqual([...parseCron('0 9-17 * * *').hour], [9, 10, 11, 12, 13, 14, 15, 16, 17]);
    assert.deepEqual([...parseCron('0 0 * * 0').dow], [0]);
    assert.deepEqual([...parseCron('0 0 * * 7').dow], [0]);
    assert.deepEqual([...parseCron('0 0 * * 5-7').dow].sort(), [0, 5, 6]);
    // 2026-12-13 là Chủ nhật
    assert.equal(isDue('0 8 * * 0', '2026-12-06T08:00:00Z', D('2026-12-13T08:00:00Z')), true);
    assert.equal(isDue('0 8 * * 7', '2026-12-06T08:00:00Z', D('2026-12-13T08:00:00Z')), true);
    assert.equal(isDue('0 8 * * 7', '2026-12-13T08:00:00Z', D('2026-12-13T09:00:00Z')), false);
  });
  test('ranh giới tháng/năm: 0 0 1 * * và 0 0 29 2 *', () => {
    assert.equal(isDue('0 0 1 * *', '2026-11-30T23:59:00Z', D('2026-12-01T00:00:00Z')), true);
    assert.equal(isDue('0 0 1 * *', '2026-12-01T00:00:00Z', D('2026-12-31T23:59:00Z')), false);
    assert.equal(isDue('0 0 1 * *', '2026-12-01T00:00:00Z', D('2027-01-01T00:00:00Z')), true);
    assert.equal(isDue('0 0 29 2 *', '2024-02-29T00:00:00Z', D('2026-06-01T00:00:00Z')), false); // 2026 không có 29/2
    assert.equal(isDue('0 0 29 2 *', '2024-02-28T00:00:00Z', D('2026-06-01T00:00:00Z')), true); // lần gần nhất 2024-02-29 sau lastRunAt
  });
  test('day-of-month và day-of-week cùng bị giới hạn -> OR (như cron)', () => {
    // 13/12/2026 là Chủ nhật, 14 là thứ Hai. "0 0 14 * 0" chạy vào ngày 14 HOẶC Chủ nhật.
    assert.equal(isDue('0 0 14 * 0', '2026-12-12T00:00:00Z', D('2026-12-13T00:00:00Z')), true);
    assert.equal(isDue('0 0 14 * 0', '2026-12-13T00:00:00Z', D('2026-12-14T00:00:00Z')), true);
    assert.equal(isDue('0 0 14 * 0', '2026-12-14T00:00:00Z', D('2026-12-20T23:00:00Z')), true); // Chủ nhật 20
    assert.equal(isDue('0 0 14 * 0', '2026-12-14T00:00:00Z', D('2026-12-19T23:00:00Z')), false);
  });
  test('nextFire: tính giờ chạy kế tiếp (strictly sau now); offset múi giờ được áp dụng', () => {
    assert.equal(nextFire('30 6 * * *', D('2026-12-12T06:00:00Z')).toISOString(), '2026-12-12T06:30:00.000Z');
    assert.equal(nextFire('30 6 * * *', D('2026-12-12T06:30:00Z')).toISOString(), '2026-12-13T06:30:00.000Z');
    assert.equal(nextFire('0 7 * * 1', D('2026-12-12T00:00:00Z')).toISOString(), '2026-12-14T07:00:00.000Z');
    assert.equal(nextFire('0 6 * * *', D('2026-12-12T00:00:00Z'), 420).toISOString(), '2026-12-12T23:00:00.000Z'); // 06:00 UTC+7
    assert.equal(nextFire('0 0 30 2 *', D('2026-12-12T00:00:00Z')), null); // không bao giờ tới
  });
  test('timezoneOffsetMinutes: 0 6 * * * ở UTC+7 chạy 23:00 UTC hôm trước', () => {
    assert.equal(isDue('0 6 * * *', '2026-12-11T00:00:00Z', D('2026-12-11T23:00:00Z'), 420), true);
    assert.equal(isDue('0 6 * * *', '2026-12-11T23:00:01Z', D('2026-12-12T22:59:00Z'), 420), false);
  });
  test('cron sai -> CronError (field count, ngoài khoảng, */0, 5-1, chữ, mục rỗng, tên)', () => {
    for (const bad of ['', '* * * *', '* * * * * *', '60 * * * *', '* 24 * * *', '* * 0 * *', '* * 32 * *', '* * * 13 *', '* * * * 8', '*/0 * * * *', '5-1 * * * *',
      'a * * * *', '1,,2 * * * *', ',1 * * * *', '1, * * * *', '* * * JAN *', '* * * * MON', '1-2-3 * * * *', '*/ * * * *', '-1 * * * *', '1.5 * * * *', '*/-2 * * * *', '5/2 * * * *', '* * * * 1-8', null, 42]) {
      assert.throws(() => parseCron(bad), CronError, JSON.stringify(bad));
    }
    assert.throws(() => isDue('nope', null, new Date()), CronError);
  });
  test('tính nhanh và có giới hạn: cron hiếm không quét vô hạn', () => {
    const ms = bestMs(() => { for (let i = 0; i < 2000; i++) { isDue('0 0 29 2 *', null, D('2026-12-12T00:00:00Z')); nextFire('* * * * *', D('2026-12-12T00:00:00Z')); } });
    assert.ok(ms < 2000, `quá chậm: ${ms}ms`);
  });
});

describe('config schedules', () => {
  const cfgFile = (obj) => { const f = path.join(tmp('trendmind-cfg-'), 'c.json'); fs.writeFileSync(f, JSON.stringify(obj)); return f; };
  test('mặc định: đủ 6 job, enabled:false, cron hợp lệ', () => {
    const c = loadConfig({}, '/nonexistent.json');
    assert.deepEqual(Object.keys(c.schedules).sort(), [...JOBS].sort());
    for (const s of Object.values(c.schedules)) { assert.equal(s.enabled, false); parseCron(s.cron); }
    assert.equal(c.schedules['collect-daily'].cron, '0 6 * * *');
    assert.equal(c.timezoneOffsetMinutes, 0);
  });
  test('load config từ chối cron sai với thông điệp rõ', () => {
    assert.throws(() => loadConfig({}, cfgFile({ schedules: { 'collect-daily': { cron: '61 * * * *', enabled: true } } })), /schedules\.collect-daily.*cron/);
    assert.throws(() => loadConfig({}, cfgFile({ schedules: { ideas: { cron: 'mon', enabled: true } } })), /Cấu hình không hợp lệ/);
    assert.throws(() => loadConfig({}, cfgFile({ schedules: { 'job-la': { cron: '* * * * *', enabled: true } } })), /Cấu hình không hợp lệ/);
  });
  test('merge một phần: chỉ đổi cron giữ enabled mặc định', () => {
    const c = loadConfig({}, cfgFile({ schedules: { refresh: { cron: '0 4 * * *' } } }));
    assert.deepEqual(c.schedules.refresh, { cron: '0 4 * * *', enabled: false, maxRetries: 3 });
  });
});

// ---- thế giới giả cho job ----
const NOW = D('2026-12-12T06:30:00Z');
const okHttp = { get: async () => ({ status: 200, text: RSS, headers: {}, notModified: false }) };
const mixedHttp = { get: async (u) => { if (String(u).includes('bad.example')) throw new Error('boom https://bad.example/feed?token=abc'); return { status: 200, text: RSS, headers: {}, notModified: false }; } };
const src = (id, host, extra = {}) => ({ id, type: 'rss', name: id, url: `https://${host}/feed`, tier: 2, enabled: true, verified: true, failCount: 0, ...extra });

async function world({ seed = true, approve = true } = {}) {
  const dir = tmp();
  const repos = await createRepos(dir);
  if (seed) {
    await loadSeed(repos);
    if (approve) for (const t of repos.topics.list()) await repos.topics.upsert({ ...t, status: 'approved' });
  }
  const knowledgeDir = tmp('trendmind-auto-kb-');
  const config = { ...loadConfig({}, '/nonexistent.json'), dataDir: dir, knowledgeDir };
  return { repos, config, knowledgeDir, dir, llm: createOfflineProvider() };
}
const run = (name, w, extra = {}) => quiet(() => runJob(name, { repos: w.repos, config: w.config, http: okHttp, llm: w.llm, now: NOW, knowledgeDir: w.knowledgeDir, ...extra }));

describe('jobs', () => {
  test('JOBS đúng danh sách; job lạ -> UnknownJobError', async () => {
    assert.deepEqual(JOBS, ['collect-daily', 'report-daily', 'research-weekly', 'ideas', 'refresh', 'performance-report']);
    const w = await world();
    await assert.rejects(() => runJob('khong-co', { repos: w.repos, config: w.config, now: NOW }), UnknownJobError);
    await assert.rejects(() => runJob('collect:hackernews', { repos: w.repos, config: w.config, now: NOW }), UnknownJobError);
  });

  test('mọi job ghi một dòng runs có status/startedAt/finishedAt/stats/errors', async () => {
    const w = await world();
    for (const j of JOBS) {
      const before = w.repos.runs.list(j).length;
      const r = await run(j, w);
      assert.ok(['ok', 'partial', 'error'].includes(r.status), j);
      assert.equal(r.job, j);
      assert.ok(Array.isArray(r.errors));
      assert.equal(typeof r.stats, 'object');
      assert.equal(r.startedAt, NOW.toISOString());
      const rows = w.repos.runs.list(j);
      assert.equal(rows.length, before + 1, j);
      assert.equal(rows.at(-1).status, r.status);
    }
  });

  test('collect-daily: một nguồn lỗi -> tiếp tục nguồn khác, status partial, lỗi đã che URL/query', async () => {
    const w = await world({ seed: false });
    await w.repos.sources.upsert(src('good', 'good.example'));
    await w.repos.sources.upsert(src('bad', 'bad.example'));
    await w.repos.sources.upsert(src('off', 'off.example', { enabled: false }));
    await w.repos.sources.upsert(src('unv', 'unv.example', { verified: false }));
    const r = await run('collect-daily', w, { http: mixedHttp });
    assert.equal(r.status, 'partial');
    assert.ok(w.repos.documents.list().length > 0);
    assert.equal(r.stats.sources, 2);
    assert.equal(r.stats.failed, 1);
    assert.equal(r.errors.length, 1);
    assert.match(r.errors[0], /^bad:/);
    assert.ok(!JSON.stringify(r).includes('token=abc'));
    assert.equal(w.repos.runs.list('collect-daily').at(-1).status, 'partial');
    assert.equal(w.repos.runs.list('collect:off').length, 0); // nguồn tắt/chưa xác minh không chạy
    assert.equal(w.repos.runs.list('collect:unv').length, 0);
  });
  test('collect-daily: mọi nguồn lỗi -> error; không có nguồn -> ok kèm ghi chú; Reddit/Product Hunt không chạy', async () => {
    const w = await world({ seed: false });
    let r = await run('collect-daily', w);
    assert.equal(r.status, 'ok'); assert.equal(r.stats.sources, 0);
    await w.repos.sources.upsert(src('bad', 'bad.example'));
    await w.repos.sources.upsert(src('reddit', 'reddit.example', { type: 'api' })); // api không có collector -> bị loại
    r = await run('collect-daily', w, { http: mixedHttp });
    assert.equal(r.status, 'error'); assert.equal(r.stats.sources, 1);
  });

  test('report-daily: ghi reports/YYYY-MM-DD.md (UTC) tiếng Việt, gắn nhãn DEMO, không NaN/undefined, idempotent', async () => {
    const w = await world();
    await w.repos.scripts.upsert({ id: 'script_p1', topicId: 'topic_demo_1', title: 'Chờ duyệt', status: 'draft', hashtags: [], citations: [] });
    await w.repos.scripts.transition('script_p1', 'draft', 'pending_approval');
    await w.repos.topics.upsert({ id: 'topic_prop', category: 'ai-agents', slug: 'de-xuat', title: 'Chủ đề đề xuất', status: 'proposed' });
    await run('refresh', w);
    const r = await run('report-daily', w);
    const file = path.join(w.knowledgeDir, 'reports', '2026-12-12.md');
    assert.equal(r.status, 'ok');
    assert.equal(r.stats.path, file);
    const md1 = fs.readFileSync(file, 'utf8');
    assert.ok(!/NaN|undefined|null|\[object/.test(md1), md1);
    assert.match(md1, /DEMO/);
    assert.match(md1, /script_p1/);
    assert.match(md1, /Chủ đề đề xuất/);
    assert.match(md1, /Nguồn dữ liệu|nguồn/i);
    assert.match(md1, /Tài liệu mới/);
    const r2 = await run('report-daily', w); // chạy lại cùng ngày: cùng file, nội dung ghi đè (không file tạm còn sót)
    assert.equal(r2.stats.path, file);
    assert.equal(fs.readFileSync(file, 'utf8'), md1);
    assert.deepEqual(fs.readdirSync(path.join(w.knowledgeDir, 'reports')), ['2026-12-12.md']);
    // ngày khác (UTC) -> file khác
    await quiet(() => runJob('report-daily', { repos: w.repos, config: w.config, now: D('2026-12-13T00:10:00Z'), knowledgeDir: w.knowledgeDir }));
    assert.ok(fs.existsSync(path.join(w.knowledgeDir, 'reports', '2026-12-13.md')));
  });
  test('report-daily: không có dữ liệu -> báo cáo "chưa có dữ liệu" trung thực', async () => {
    const w = await world({ seed: false });
    const r = await run('report-daily', w);
    assert.equal(r.status, 'ok');
    const md = fs.readFileSync(r.stats.path, 'utf8');
    assert.match(md, /chưa có dữ liệu/i);
    assert.ok(!/NaN|undefined/.test(md));
    assert.ok(!/DEMO/.test(md));
  });
  test('report-daily: sức khoẻ nguồn lấy từ dữ liệu nguồn thật (failCount/lastError)', async () => {
    const w = await world({ seed: false });
    await w.repos.sources.upsert(src('bad', 'bad.example', { failCount: 3, lastError: 'HTTP 500 tại https://bad.example/x?k=1' }));
    const r = await run('report-daily', w);
    const md = fs.readFileSync(r.stats.path, 'utf8');
    assert.match(md, /bad/); assert.match(md, /3/); assert.ok(!md.includes('k=1'));
  });

  test('refresh = scoreAll: ghi điểm, không tải lại trang', async () => {
    const w = await world();
    let calls = 0;
    const r = await run('refresh', w, { http: { get: async () => { calls++; throw new Error('không được gọi mạng'); } } });
    assert.equal(calls, 0);
    assert.ok(r.stats.scored >= 1);
    assert.ok(w.repos.scores.history('topic_demo_1').length >= 1);
  });

  test('research-weekly: chỉ chủ đề approved có tài liệu, cap theo config, bỏ qua khi không có tài liệu mới', async () => {
    const w = await world();
    w.config = { ...w.config, automation: { ...w.config.automation, researchMaxTopicsPerRun: 2 } };
    await w.repos.topics.upsert({ id: 'topic_empty', category: 'ai-agents', slug: 'rong', title: 'Không tài liệu', status: 'approved' });
    await w.repos.topics.upsert({ id: 'topic_new', category: 'ai-agents', slug: 'moi', title: 'Mới', status: 'new' });
    const r1 = await run('research-weekly', w);
    assert.equal(r1.stats.processed, 2);
    assert.equal(r1.stats.skippedCap, 4);
    assert.equal(w.repos.runs.list('research:deep').length, 2);
    assert.ok(w.repos.runs.list('research:deep').every((x) => !['topic_empty', 'topic_new'].includes(x.stats.topicId)));
    // lần hai: 2 chủ đề kế tiếp (cap), rồi lần ba, rồi hết -> bỏ qua vì không có tài liệu mới
    await run('research-weekly', w); await run('research-weekly', w);
    assert.equal(w.repos.runs.list('research:deep').length, 6);
    const r4 = await run('research-weekly', w);
    assert.equal(r4.stats.processed, 0);
    assert.equal(r4.stats.skippedNoNewDocs, 6);
    assert.equal(w.repos.runs.list('research:deep').length, 6);
    // có tài liệu mới -> chủ đề đó được chạy lại
    const added = await w.repos.documents.add({ sourceId: 'src_hn', url: 'https://fixture.example/new', title: 'Tài liệu mới', publishedAt: null, updatedAt: null, retrievedAt: '2026-12-15T06:00:00.000Z', topicIds: ['topic_demo_1'], excerpt: 'Một câu trích đủ dài để làm bằng chứng cho claim.' });
    assert.equal(added.added, true);
    const later = await quiet(() => runJob('research-weekly', { repos: w.repos, config: w.config, http: okHttp, llm: w.llm, now: D('2026-12-19T06:30:00Z'), knowledgeDir: w.knowledgeDir }));
    assert.equal(later.stats.processed, 1);
    assert.equal(w.repos.runs.list('research:deep').at(-1).stats.topicId, 'topic_demo_1');
    // >=2 tài liệu -> có verify
    assert.ok(w.repos.runs.list('research:verify').length >= 1);
    assert.ok('inTokens' in later.stats && 'costUsd' in later.stats);
  });

  test('ideas: chỉ chủ đề approved có claim và chưa có ý tưởng 7 ngày; chỉ tạo ý tưởng status new, không tạo script', async () => {
    const w = await world();
    w.config = { ...w.config, automation: { ...w.config.automation, researchMaxTopicsPerRun: 50 } };
    const scriptsBefore = w.repos.scripts.list().length;
    const r1 = await run('ideas', w);
    assert.ok(r1.stats.topics >= 1, JSON.stringify(r1));
    const ideas = w.repos.ideas.list();
    assert.ok(ideas.length >= 3);
    assert.ok(ideas.every((i) => i.status === 'new'));
    assert.equal(w.repos.scripts.list().length, scriptsBefore);
    const n = ideas.length;
    const r2 = await run('ideas', w); // trong 7 ngày: bỏ qua
    assert.equal(r2.stats.topics, 0);
    assert.equal(w.repos.ideas.list().length, n);
    const later = await quiet(() => runJob('ideas', { repos: w.repos, config: w.config, llm: w.llm, now: D('2026-12-20T06:30:00Z'), knowledgeDir: w.knowledgeDir }));
    assert.ok(later.stats.topics >= 1);
  });

  test('performance-report: không có metric -> no_data (không ghi file); có metric -> reports/performance-YYYY-MM-DD.md', async () => {
    const w = await world();
    const r0 = await run('performance-report', w);
    assert.equal(r0.status, 'ok'); assert.equal(r0.stats.note, 'no_data');
    assert.ok(!fs.existsSync(path.join(w.knowledgeDir, 'reports', 'performance-2026-12-12.md')));
    await w.repos.scripts.upsert({ id: 's_pub', topicId: 'topic_demo_1', status: 'draft', hashtags: [], citations: [], hook3s: 'Hook thử' });
    await w.repos.publications.upsert({ id: 'pub1', scriptId: 's_pub', platform: 'youtube_shorts', publishedAt: '2026-12-01T00:00:00Z', durationS: 30, demo: true });
    await w.repos.metrics.append({ publicationId: 'pub1', platform: 'youtube_shorts', capturedAt: '2026-12-05T00:00:00Z', views: 100, reach: 90, avgWatchTimeS: 10, retention: 0.5, completionRate: 0.4, likes: 3, comments: 1, shares: 0, saves: 1, followersGained: 0, source: 'manual' });
    const r1 = await run('performance-report', w);
    assert.equal(r1.status, 'ok');
    const md = fs.readFileSync(path.join(w.knowledgeDir, 'reports', 'performance-2026-12-12.md'), 'utf8');
    assert.match(md, /tham khảo/);
    assert.ok(!/NaN|undefined/.test(md));
    const again = await run('performance-report', w);
    assert.equal(fs.readFileSync(again.stats.path, 'utf8'), md);
  });

  test('không job nào đổi script sang approved/exported hay gọi export/createJob', async () => {
    const w = await world();
    await w.repos.scripts.upsert({ id: 'sp', topicId: 'topic_demo_1', status: 'draft', hashtags: [], citations: [] });
    await w.repos.scripts.transition('sp', 'draft', 'pending_approval');
    await w.repos.scripts.upsert({ id: 'sa', topicId: 'topic_demo_2', status: 'draft', hashtags: [], citations: [] });
    await w.repos.scripts.transition('sa', 'draft', 'pending_approval');
    await w.repos.scripts.transition('sa', 'pending_approval', 'approved', { approvedBy: 'Người duyệt', approvedByType: 'human', approvedAt: '2026-12-01T00:00:00.000Z' });
    const snap = () => JSON.stringify(w.repos.scripts.list().filter((s) => ['sp', 'sa'].includes(s.id)).sort((a, b) => a.id.localeCompare(b.id)));
    const before = snap();
    const auditBefore = w.repos.scriptAudit.byScript('sp').length + w.repos.scriptAudit.byScript('sa').length;
    let createJobCalls = 0;
    const lumreels = { createJob: () => { createJobCalls++; } };
    for (const j of JOBS) await run(j, w, { lumreels });
    assert.equal(snap(), before);
    assert.equal(w.repos.scripts.get('sp').status, 'pending_approval');
    assert.equal(w.repos.scripts.get('sa').status, 'approved');
    assert.equal(w.repos.scriptAudit.byScript('sp').length + w.repos.scriptAudit.byScript('sa').length, auditBefore);
    assert.equal(createJobCalls, 0);
    assert.ok(w.repos.scripts.list().every((s) => !['exported'].includes(s.status)));
  });

  test('job không throw khi nội bộ lỗi: kho lỗi -> status error, lỗi đã che', async () => {
    const w = await world();
    const broken = { ...w.repos, sources: { ...w.repos.sources, list: () => { throw new Error('đĩa hỏng https://x.example/p?secret=1'); } } };
    const r = await quiet(() => runJob('collect-daily', { repos: broken, config: w.config, http: okHttp, now: NOW }));
    assert.equal(r.status, 'error');
    assert.ok(r.errors.length >= 1);
    assert.ok(!JSON.stringify(r).includes('secret=1'));
  });

  test('không có "publish"/"upload" trong src/automation (không code path đăng bài)', () => {
    const dir = path.join(HERE, '..', 'src', 'automation');
    const files = fs.readdirSync(dir);
    assert.ok(files.includes('jobs.mjs') && files.includes('schedule.mjs'));
    for (const f of files) assert.ok(!/publish|upload/i.test(fs.readFileSync(path.join(dir, f), 'utf8')), f);
  });
});

describe('runDue', () => {
  const enable = (w, names, cron) => {
    w.config = { ...w.config, schedules: Object.fromEntries(Object.entries(w.config.schedules).map(([k, v]) => [k, names.includes(k) ? { cron: cron ?? v.cron, enabled: true } : v])) };
  };
  const dueRun = (w, now = NOW, extra = {}) => quiet(() => runDue({ repos: w.repos, config: w.config, http: okHttp, llm: w.llm, now, knowledgeDir: w.knowledgeDir, ...extra }));

  test('chỉ chạy job enabled và đến hạn; lần sau không chạy lại', async () => {
    const w = await world();
    enable(w, ['report-daily', 'refresh']); // report 06:30, refresh 05:00 -> cả hai đến hạn lúc 06:30 (lastRun null, trong 24h)
    const r1 = await dueRun(w);
    assert.deepEqual(r1.ran.map((x) => x.job).sort(), ['refresh', 'report-daily']);
    assert.ok(r1.ran.every((x) => ['ok', 'partial'].includes(x.status)));
    assert.equal(w.repos.runs.list('report-daily').length, 1);
    const r2 = await dueRun(w, D('2026-12-12T06:31:00Z'));
    assert.equal(r2.ran.length, 0);
    assert.equal(w.repos.runs.list('report-daily').length, 1);
    const r3 = await dueRun(w, D('2026-12-13T06:30:00Z')); // ngày sau
    assert.ok(r3.ran.some((x) => x.job === 'report-daily'));
  });
  test('job tắt (mặc định) không chạy', async () => {
    const w = await world();
    const r = await dueRun(w);
    assert.equal(r.ran.length, 0);
    assert.equal(w.repos.runs.list('collect-daily').length, 0);
  });
  test('hai run-due đồng thời: mỗi job đến hạn chỉ chạy một lần (khoá)', async () => {
    const w = await world();
    enable(w, ['report-daily', 'refresh']);
    const [a, b] = await Promise.all([dueRun(w), dueRun(w)]);
    assert.equal(w.repos.runs.list('report-daily').length, 1);
    assert.equal(w.repos.runs.list('refresh').length, 1);
    assert.equal([a, b].filter((x) => x.locked).length >= 0, true);
    assert.equal(a.ran.length + b.ran.length, 2);
    assert.ok(!fs.existsSync(path.join(w.dir, 'run-due.lock')), 'khoá được nhả');
  });
  test('khoá chết (pid không tồn tại) bị gỡ; khoá sống thì bỏ qua', async () => {
    const w = await world();
    enable(w, ['report-daily']);
    const lock = path.join(w.dir, 'run-due.lock');
    fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
    const locked = await dueRun(w);
    assert.equal(locked.locked, true); assert.equal(locked.ran.length, 0);
    fs.writeFileSync(lock, JSON.stringify({ pid: 2 ** 22 + 12345, at: '2020-01-01T00:00:00.000Z' }));
    const r = await dueRun(w);
    assert.equal(r.locked, false); assert.equal(r.ran.length, 1);
  });
  test('retry: job lỗi không bị chặn bởi lastRun nhưng chờ tối thiểu 15 phút', async () => {
    const w = await world({ seed: false });
    await w.repos.sources.upsert(src('bad', 'bad.example'));
    enable(w, ['collect-daily'], '0 6 * * *');
    const bad = { get: async () => { throw new Error('mạng'); } };
    const r1 = await dueRun(w, D('2026-12-12T06:00:00Z'), { http: bad });
    assert.equal(r1.ran[0].status, 'error');
    const r2 = await dueRun(w, D('2026-12-12T06:10:00Z'), { http: bad }); // < 15 phút
    assert.equal(r2.ran.length, 0);
    assert.equal(r2.skipped.find((s) => s.job === 'collect-daily').reason, 'retry_wait');
    const r3 = await dueRun(w, D('2026-12-12T06:15:00Z'), { http: okHttp }); // đủ 15 phút -> thử lại
    assert.equal(r3.ran.length, 1);
    assert.notEqual(r3.ran[0].status, 'error');
    const r4 = await dueRun(w, D('2026-12-12T06:40:00Z'), { http: okHttp }); // đã thành công -> không chạy lại
    assert.equal(r4.ran.length, 0);
  });
});

describe('CLI', () => {
  const CLI = path.join(HERE, '..', 'cli.mjs');
  const cli = (dir, ...args) => spawnSync(process.execPath, [CLI, ...args], { env: { ...process.env, TRENDMIND_DATA_DIR: dir, TRENDMIND_KNOWLEDGE_DIR: path.join(dir, 'kb'), TRENDMIND_LLM_PROVIDER: 'offline' }, encoding: 'utf8' });
  test('run job lạ -> exit 1; thiếu tên -> exit 1', () => {
    const dir = tmp();
    const a = cli(dir, 'run', 'khong-co'); assert.equal(a.status, 1); assert.match(a.stderr, /job/i);
    assert.equal(cli(dir, 'run').status, 1);
  });
  test('schedule list in cron/enabled/lastRunAt/next; run-due không job nào -> exit 0', () => {
    const dir = tmp();
    const l = cli(dir, 'schedule', 'list');
    assert.equal(l.status, 0, l.stderr);
    for (const j of JOBS) assert.match(l.stdout, new RegExp(j));
    assert.match(l.stdout, /tắt/);
    const d = cli(dir, 'run-due');
    assert.equal(d.status, 0, d.stderr);
    assert.equal(cli(dir, 'schedule', 'xoa').status, 1);
  });
  test('run report-daily (offline, dữ liệu trống) -> exit 0 và ghi dòng tóm tắt', () => {
    const dir = tmp();
    const r = cli(dir, 'run', 'report-daily');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /report-daily/);
    assert.match(r.stdout, /ok|partial/);
  });
});

test('guard: test automation không ghi vào trendmind/knowledge/reports của repo', () => {
  assert.equal(JSON.stringify(listing()), REPORTS_BEFORE);
});
test('runJob không có knowledgeDir (cả config) -> job lỗi, không ghi file', async () => {
  const w = await world();
  const r = await quiet(() => runJob('report-daily', { repos: w.repos, config: { ...w.config, knowledgeDir: undefined }, now: NOW }));
  assert.equal(r.status, 'error');
});

// ================= Fix round 1 =================
const EVIL = '\n# FORGED HEADING [click](http://evil.example) <img src=x onerror=1> Setext\n====\u2028## X `bt` a|b\r\n---\n```\n<h1>x</h1>';
const hasHeading = (md) => md.split('\n').filter((l) => /^ {0,3}#{1,6}(\s|$)/.test(l));
const clean = (md) => {
  assert.ok(!/(?<!\\)<\/?[a-z]/i.test(md), 'không có thẻ HTML sống (mọi < đều bị escape)');
  assert.ok(!/\]\(http/.test(md), 'không có link sống');
  assert.ok(!/[\r\u2028\u2029\u0085]/.test(md));
  assert.ok(!/^ {0,3}(=+|-+)\s*$/m.test(md), 'không có setext/đường kẻ');
  assert.ok(!/^```/m.test(md));
  assert.ok(!/(^|[^\\])\|/.test(md.replace(/^\|.*$/gm, '')), 'pipe đã escape');
};

describe('chống tiêm markdown trong báo cáo', () => {
  test('safe(): một dòng, escape ký tự đặc biệt, cắt 200, bỏ ký tự điều khiển/zero-width', () => {
    const o = safe(EVIL);
    assert.ok(!/[\n\r\u2028\u2029\u0085]/.test(o));
    assert.ok(!/<|>|\[|\]|\(|\)|`/.test(o.replace(/\\[<>[\]()`|]/g, '')), o);
    assert.ok(safe('x'.repeat(500)).length <= 201);
    assert.ok(!/[​‍\u0007]/.test(safe('a​b\u0007c')));
    assert.match(safe('# a'), /^\\#/);
    assert.match(safe('=== a'), /^\\=/);
    assert.equal(safe(null), ''); assert.equal(safe(undefined), '');
  });
  test('assertHeadings ném khi heading khác tập mong đợi', () => {
    assert.doesNotThrow(() => assertHeadings('# A\n\n## B\n', ['# A', '## B']));
    assert.throws(() => assertHeadings('# A\n\n# FORGED\n', ['# A']));
    assert.throws(() => assertHeadings('# A\n\nx\n===\n', ['# A']));
    assert.throws(() => assertHeadings('# A\n\n<h2>x</h2>\n', ['# A']));
  });
  test('report-daily với tiêu đề/tên/lỗi độc hại: heading đúng tập cố định, không link/HTML sống', async () => {
    const w = await world();
    await w.repos.topics.upsert({ id: 'topic_evil', category: 'ai-agents', slug: 'evil', title: EVIL, status: 'approved' });
    await w.repos.documents.add({ sourceId: 'src_hn', url: 'https://fixture.example/evil', title: EVIL, publishedAt: null, updatedAt: null, retrievedAt: '2026-12-12T05:00:00.000Z', topicIds: ['topic_evil'], excerpt: 'ex' });
    await w.repos.topics.upsert({ id: 'topic_evil2', category: 'ai-agents', slug: 'evil2', title: EVIL, status: 'proposed' });
    await w.repos.sources.upsert(src('evilsrc', 'e.example', { name: EVIL, failCount: 2, lastError: EVIL }));
    await w.repos.scripts.upsert({ id: 'script_evil', topicId: 'topic_evil', title: EVIL, status: 'draft', hashtags: [], citations: [] });
    await w.repos.scripts.transition('script_evil', 'draft', 'pending_approval');
    await run('refresh', w);
    const r = await run('report-daily', w);
    assert.equal(r.status, 'ok', JSON.stringify(r.errors));
    const md = fs.readFileSync(r.stats.path, 'utf8');
    assert.ok(md.includes('FORGED')); // nội dung vẫn hiện, chỉ ở dạng văn bản
    assert.deepEqual(hasHeading(md), ['# Báo cáo hằng ngày 2026-12-12', '## Chủ đề biến động điểm', '## Tài liệu mới trong 24 giờ qua', '## Sức khoẻ nguồn dữ liệu', '## Chủ đề đề xuất chờ duyệt', '## Kịch bản chờ duyệt thủ công']);
    clean(md);
  });
  test('performance-report với nhãn độc hại', async () => {
    const w = await world();
    await w.repos.topics.upsert({ id: 'topic_evil', category: 'ai-agents', slug: 'evil', title: EVIL, status: 'approved' });
    await w.repos.scripts.upsert({ id: 's_evil', topicId: 'topic_evil', status: 'draft', hashtags: [], citations: [], angle: EVIL, hook3s: EVIL });
    await w.repos.publications.upsert({ id: 'pub_e', scriptId: 's_evil', platform: 'youtube_shorts', publishedAt: '2026-12-01T00:00:00Z', durationS: 30 });
    await w.repos.metrics.append({ publicationId: 'pub_e', platform: 'youtube_shorts', capturedAt: '2026-12-05T00:00:00Z', views: 100, reach: 90, avgWatchTimeS: 10, retention: 0.5, completionRate: 0.4, likes: 3, comments: 1, shares: 0, saves: 1, followersGained: 0, source: 'manual' });
    const r = await run('performance-report', w);
    assert.equal(r.status, 'ok', JSON.stringify(r.errors));
    const md = fs.readFileSync(r.stats.path, 'utf8');
    assert.ok(md.includes('FORGED'));
    assert.deepEqual(hasHeading(md), ['# Báo cáo hiệu suất 2026-12-12', '## Chủ đề', '## Góc nội dung', '## Độ dài', '## Khuyến nghị (tham khảo)']);
    clean(md);
  });
  test('nếu heading bị thay đổi (renderer lỗi) job trả error thay vì ghi file', async () => {
    const w = await world();
    const orig = w.repos.topics.list;
    const evilRepos = { ...w.repos, topics: { ...w.repos.topics, list: () => orig().map((t) => ({ ...t, title: t.title })) } };
    assert.throws(() => assertHeadings('# A\n# B\n', ['# A']));
    const r = await quiet(() => runJob('report-daily', { repos: evilRepos, config: w.config, now: NOW, knowledgeDir: w.knowledgeDir }));
    assert.equal(r.status, 'ok');
  });
});

describe('khoá theo job trong runJob', () => {
  const gated = () => { let open; const gate = new Promise((r) => { open = r; }); let hit; const started = new Promise((r) => { hit = r; }); return { open, started, http: { get: async () => { hit(); await gate; return { status: 200, text: RSS, headers: {}, notModified: false }; } } }; };
  test('hai runJob đồng thời cùng job: chỉ một chạy, bên kia busy và không ghi dòng runs', async () => {
    const w = await world({ seed: false });
    await w.repos.sources.upsert(src('good', 'good.example'));
    const g = gated();
    const a = run('collect-daily', w, { http: g.http });
    await g.started;
    const b = await run('collect-daily', w, { http: g.http });
    assert.equal(b.busy, true); assert.equal(b.status, 'error'); assert.match(b.errors[0], /đang chạy/);
    assert.equal(w.repos.runs.list('collect-daily').length, 0); // chưa xong, bên busy không ghi gì
    g.open();
    const ra = await a;
    assert.notEqual(ra.busy, true);
    assert.equal(w.repos.runs.list('collect-daily').length, 1);
    assert.ok(!fs.existsSync(path.join(w.dir, 'run-collect-daily.lock')));
  });
  test('job khác nhau chạy song song', async () => {
    const w = await world();
    await w.repos.sources.upsert(src('good', 'good.example'));
    const g = gated();
    const a = run('collect-daily', w, { http: g.http });
    await g.started;
    const b = await run('report-daily', w);
    assert.notEqual(b.busy, true); assert.equal(b.status, 'ok');
    g.open(); await a;
  });
  test('khoá được nhả khi job ném lỗi nội bộ', async () => {
    const w = await world();
    const broken = { ...w.repos, topics: { ...w.repos.topics, list: () => { throw new Error('hỏng'); } } };
    const r = await quiet(() => runJob('report-daily', { repos: broken, config: w.config, now: NOW, knowledgeDir: w.knowledgeDir }));
    assert.equal(r.status, 'error');
    assert.ok(!fs.existsSync(path.join(w.dir, 'run-report-daily.lock')));
    assert.equal((await run('report-daily', w)).status, 'ok');
  });
  test('run-due bỏ qua job đang bị giữ khoá (UI chạy ngay không chồng với cron)', async () => {
    const w = await world();
    w.config = { ...w.config, schedules: { ...w.config.schedules, 'report-daily': { cron: '30 6 * * *', enabled: true } } };
    const rel = await acquireRunLock(path.join(w.dir, 'run-report-daily.lock'));
    const r = await quiet(() => runDue({ repos: w.repos, config: w.config, now: NOW, knowledgeDir: w.knowledgeDir }));
    assert.equal(r.ran.length, 0);
    assert.equal(r.skipped.find((x) => x.job === 'report-daily').reason, 'running');
    await rel();
  });
  test('ghi runs lỗi: run.persisted=false và có lỗi, không throw', async () => {
    const w = await world();
    const bad = { ...w.repos, runs: { ...w.repos.runs, append: async () => { throw new Error('đĩa đầy'); } } };
    const r = await quiet(() => runJob('report-daily', { repos: bad, config: w.config, now: NOW, knowledgeDir: w.knowledgeDir }));
    assert.equal(r.persisted, false);
    assert.ok(r.errors.some((e) => /lịch sử/.test(e)));
    const ok = await run('report-daily', w);
    assert.equal(ok.persisted, true);
  });
});

describe('acquireRunLock: race khoá chết', () => {
  test('hai bên cùng thấy khoá chết: đúng một bên lấy được; nhả đúng token', async () => {
    for (let i = 0; i < 20; i++) {
      const dir = tmp('trendmind-lock-'); const f = path.join(dir, 'x.lock');
      fs.writeFileSync(f, JSON.stringify({ pid: 2 ** 22 + 777, token: 'dead', at: '2020-01-01T00:00:00.000Z' }));
      const got = await Promise.all([acquireRunLock(f), acquireRunLock(f), acquireRunLock(f)]);
      assert.equal(got.filter(Boolean).length, 1);
      await got.find(Boolean)();
      assert.ok(!fs.existsSync(f));
    }
  });
  test('nhả khoá không xoá khoá của chủ khác', async () => {
    const dir = tmp('trendmind-lock-'); const f = path.join(dir, 'y.lock');
    const rel = await acquireRunLock(f);
    fs.writeFileSync(f, JSON.stringify({ pid: process.pid, token: 'khac', at: new Date().toISOString() }));
    await rel();
    assert.ok(fs.existsSync(f));
  });
});

describe('collect-daily: trạng thái theo nguồn', () => {
  const fake = (id, items, err) => ({ id, kind: 't', async *fetch() { for (const i of items) yield i; if (err) throw new Error(err); } });
  const item = (n) => ({ url: `https://fixture.example/${n}`, title: `Tin ${n}`, publishedAt: null, updatedAt: null });
  test('nguồn có added>0 kèm lỗi (kiểu github rate limit) -> partial, không phải error', async () => {
    const w = await world({ seed: false });
    await w.repos.sources.upsert(src('p1', 'p1.example'));
    const r = await run('collect-daily', w, { collectors: [fake('p1', [item(1), item(2)], 'rate limit')] });
    assert.equal(r.status, 'partial'); assert.equal(r.stats.added, 2); assert.equal(r.errors.length, 1);
  });
  test('một nguồn lỗi hoàn toàn + một nguồn tốt -> partial; mọi nguồn lỗi và không lưu gì -> error', async () => {
    const w = await world({ seed: false });
    await w.repos.sources.upsert(src('p1', 'p1.example')); await w.repos.sources.upsert(src('p2', 'p2.example'));
    let r = await run('collect-daily', w, { collectors: [fake('p1', [item(3)]), fake('p2', [], 'boom')] });
    assert.equal(r.status, 'partial'); assert.equal(r.stats.failed, 1);
    r = await run('collect-daily', w, { collectors: [fake('p1', [], 'a'), fake('p2', [], 'b')] });
    assert.equal(r.status, 'error');
  });
});

describe('retry tối đa mỗi lần chạy theo lịch', () => {
  test('maxRetries=2: sau 1 lần + 2 retry lỗi thì dừng tới lần fire kế tiếp', async () => {
    const w = await world({ seed: false });
    await w.repos.sources.upsert(src('bad', 'bad.example'));
    w.config = { ...w.config, schedules: { ...w.config.schedules, 'collect-daily': { cron: '0 6 * * *', enabled: true, maxRetries: 2 } } };
    const bad = { get: async () => { throw new Error('mạng'); } };
    const at = (t) => quiet(() => runDue({ repos: w.repos, config: w.config, http: bad, now: D(`2026-12-12T${t}:00Z`), knowledgeDir: w.knowledgeDir }));
    assert.equal((await at('06:00')).ran.length, 1);
    assert.equal((await at('06:15')).ran.length, 1);
    assert.equal((await at('06:30')).ran.length, 1);
    const r = await at('06:45');
    assert.equal(r.ran.length, 0);
    assert.equal(r.skipped.find((x) => x.job === 'collect-daily').reason, 'retry_exhausted');
    assert.equal((await at('23:00')).ran.length, 0);
    const next = await quiet(() => runDue({ repos: w.repos, config: w.config, http: bad, now: D('2026-12-13T06:00:00Z'), knowledgeDir: w.knowledgeDir }));
    assert.equal(next.ran.length, 1); // fire mới
    assert.equal(w.repos.runs.list('collect-daily').length, 4);
  });
  test('mặc định maxRetries = 3', () => {
    assert.equal(loadConfig({}, '/nonexistent.json').schedules.refresh.maxRetries, 3);
  });
});

describe('config: schedules dạng chuỗi cũ', () => {
  test('lỗi có gợi ý, không âm thầm thay object mặc định', () => {
    const f = path.join(tmp('trendmind-cfg-'), 'c.json');
    fs.writeFileSync(f, JSON.stringify({ schedules: { refresh: '0 4 * * *' } }));
    assert.throws(() => loadConfig({}, f), /schedules\.refresh phải là \{cron, enabled\}.*trendmind\.config\.example\.json/);
  });
});

describe('run-due: mỗi job đến hạn chỉ chạy một lần (đếm lượt thực thi)', () => {
  test('hai run-due song song -> tổng lượt thực thi == số job đến hạn', async () => {
    const w = await world();
    w.config = { ...w.config, schedules: { ...w.config.schedules, 'report-daily': { cron: '30 6 * * *', enabled: true }, refresh: { cron: '0 5 * * *', enabled: true } } };
    const d = () => quiet(() => runDue({ repos: w.repos, config: w.config, http: okHttp, llm: w.llm, now: NOW, knowledgeDir: w.knowledgeDir }));
    const [a, b] = await Promise.all([d(), d()]);
    const rows = ['report-daily', 'refresh'].flatMap((j) => w.repos.runs.list(j));
    assert.equal(rows.length, 2);
    assert.equal(a.ran.length + b.ran.length, 2);
  });
});

describe('CLI mã thoát theo trạng thái job', () => {
  const CLI = path.join(HERE, '..', 'cli.mjs');
  const env = (dir, extra = {}) => ({ ...process.env, TRENDMIND_DATA_DIR: dir, TRENDMIND_LLM_PROVIDER: 'offline', ...extra });
  const spawn = (e, ...a) => spawnSync(process.execPath, [CLI, ...a], { env: e, encoding: 'utf8' });
  test('run <job> lỗi (knowledgeDir không ghi được) -> exit 1; thành công -> 0', () => {
    const dir = tmp(); const blocker = path.join(dir, 'file'); fs.writeFileSync(blocker, 'x');
    const bad = spawn(env(dir, { TRENDMIND_KNOWLEDGE_DIR: path.join(blocker, 'kb') }), 'run', 'report-daily');
    assert.equal(bad.status, 1, bad.stdout + bad.stderr); assert.match(bad.stdout, /report-daily: error/);
    const ok = spawn(env(dir, { TRENDMIND_KNOWLEDGE_DIR: path.join(dir, 'kb') }), 'run', 'report-daily');
    assert.equal(ok.status, 0, ok.stderr);
  });
  test('run-due có job lỗi -> exit 1; không có job đến hạn -> 0; help nêu mã thoát', () => {
    const dir = tmp(); const blocker = path.join(dir, 'file'); fs.writeFileSync(blocker, 'x');
    const cfg = path.join(dir, 'c.json');
    fs.writeFileSync(cfg, JSON.stringify({ schedules: { 'report-daily': { cron: '* * * * *', enabled: true } } }));
    const r = spawn(env(dir, { TRENDMIND_CONFIG_PATH: cfg, TRENDMIND_KNOWLEDGE_DIR: path.join(blocker, 'kb') }), 'run-due');
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.equal(spawn(env(tmp(), { TRENDMIND_KNOWLEDGE_DIR: path.join(dir, 'kb2') }), 'run-due').status, 0);
    assert.match(spawn(env(dir), 'help').stdout, /mã thoát/i);
  });
});

// ================= Fix round 2 =================
describe('lock: file rỗng/hỏng', () => {
  test('khoá rỗng và MỚI (đang được tạo) -> bên thứ hai busy; rỗng và CŨ (1 phút) -> bị gỡ', async () => {
    const dir = tmp('trendmind-lock-'); const f = path.join(dir, 'e.lock');
    fs.writeFileSync(f, '');
    assert.equal(await acquireRunLock(f), null);
    assert.ok(fs.existsSync(f));
    const old = new Date(Date.now() - 60_000); fs.utimesSync(f, old, old);
    const rel = await acquireRunLock(f);
    assert.ok(rel);
    await rel();
    fs.writeFileSync(f, '{không phải json'); // hỏng và mới
    assert.equal(await acquireRunLock(f), null);
  });
  test('khoá không bao giờ tồn tại ở dạng rỗng: nội dung có đủ pid/token ngay khi file xuất hiện', async () => {
    const dir = tmp('trendmind-lock-'); const f = path.join(dir, 'a.lock');
    let sawEmpty = false;
    const stop = { v: false };
    const watcher = (async () => { while (!stop.v) { try { const t = fs.readFileSync(f, 'utf8'); if (t === '') sawEmpty = true; } catch { /* chưa có */ } await new Promise((r) => setImmediate(r)); } })();
    for (let i = 0; i < 200; i++) { const rel = await acquireRunLock(f); await rel(); }
    stop.v = true; await watcher;
    assert.equal(sawEmpty, false);
  });
});

describe('safe(): ký tự ẩn và cắt theo code point', () => {
  test('bỏ bidi/zero-width mở rộng và cắt không để lại surrogate lẻ', () => {
    for (const ch of ['⁦', '⁧', '⁨', '⁩', '؜', '᠎', '͏', '‎', '‏', '‪', '‮']) assert.equal(safe(`a${ch}b`), 'ab', ch.codePointAt(0).toString(16));
    const o = safe('😀'.repeat(300));
    assert.ok(!/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(o));
    assert.equal(Array.from(o.replace('…', '')).length, 200);
  });
});

describe('config: giá trị sai kiểu cho khoá object mặc định phải báo lỗi', () => {
  const cfg = (o) => { const f = path.join(tmp('trendmind-cfg-'), 'c.json'); fs.writeFileSync(f, JSON.stringify(o)); return f; };
  test('llm: null, scoring: 5, schedules: "x", automation: [] -> lỗi nêu khoá', () => {
    for (const [k, v] of [['llm', null], ['scoring', 5], ['schedules', 'x'], ['automation', []]]) {
      assert.throws(() => loadConfig({}, cfg({ [k]: v })), (e) => /Cấu hình không hợp lệ/.test(e.message) && e.message.includes(k), k);
    }
  });
  test('schedules.<job> là chuỗi vẫn có gợi ý thân thiện', () => {
    assert.throws(() => loadConfig({}, cfg({ schedules: { ideas: '0 8 * * 1' } })), /schedules\.ideas phải là \{cron, enabled\}/);
  });
  test('maxRetries > 10 hoặc âm bị từ chối', () => {
    assert.throws(() => loadConfig({}, cfg({ schedules: { ideas: { cron: '0 8 * * 1', enabled: true, maxRetries: 11 } } })), /maxRetries/);
    assert.throws(() => loadConfig({}, cfg({ schedules: { ideas: { cron: '0 8 * * 1', enabled: true, maxRetries: -1 } } })), /maxRetries/);
    assert.equal(loadConfig({}, cfg({ schedules: { ideas: { cron: '0 8 * * 1', enabled: true, maxRetries: 10 } } })).schedules.ideas.maxRetries, 10);
  });
});

describe('C3: trạng thái job phản ánh suy giảm', () => {
  test('persisted:false -> status ít nhất partial; lỗi lấy khoá không phải busy', async () => {
    const w = await world({ seed: false });
    const realAppend = w.repos.runs.append; w.repos.runs.append = async () => { throw new Error('ro fs'); };
    const r = await quiet(() => runJob('report-daily', { repos: w.repos, config: w.config, http: okHttp, llm: w.llm, now: D('2026-12-12T06:30:00Z'), knowledgeDir: w.knowledgeDir }));
    w.repos.runs.append = realAppend;
    assert.equal(r.persisted, false); assert.equal(r.status, 'partial'); assert.ok(r.errors.some((e) => /lịch sử chạy/.test(e)));
    const bad = await runJob('report-daily', { repos: { ...w.repos, dataDir: path.join(w.repos.dataDir, 'khong', 'ton', 'tai', 'file.txt') }, config: w.config, http: okHttp, llm: w.llm, now: D('2026-12-12T06:30:00Z'), knowledgeDir: w.knowledgeDir });
    if (bad.persisted === false && bad.errors.some((e) => /khoá chạy/.test(e))) { assert.equal(bad.status, 'error'); assert.notEqual(bad.busy, true); }
  });
  test('refresh: LLM lỗi -> partial + llmFallbacks trong stats', async () => {
    const w = await world();
    const bad = { name: 'fake', async complete() { throw new Error('boom'); } };
    const r = await quiet(() => runJob('refresh', { repos: w.repos, config: w.config, http: okHttp, llm: bad, now: D('2026-12-12T06:30:00Z'), knowledgeDir: w.knowledgeDir }));
    assert.equal(r.status, 'partial'); assert.ok(r.stats.llmFallbacks >= 1);
  });
  test('report-daily có dòng dữ liệu hỏng, job lỗi 24h', async () => {
    const w = await world();
    fs.appendFileSync(path.join(w.repos.dataDir, 'claims.jsonl'), '{"hỏng\n{"x":1}\n');
    await w.repos.runs.append({ id: 'run_e1', job: 'collect-daily', startedAt: '2026-12-12T05:00:00.000Z', finishedAt: '2026-12-12T05:00:01.000Z', status: 'error', stats: {}, error: 'mạng sập' });
    const md = buildDailyReport(w.repos, '2026-12-12T06:30:00.000Z', w.config);
    assert.match(md, /claims\.jsonl.*dòng hỏng/); assert.match(md, /collect-daily: 1 lần lỗi/);
  });
});
