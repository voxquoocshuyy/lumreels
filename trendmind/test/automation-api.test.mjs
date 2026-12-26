// Test API Automation/Settings: lịch (GET/PUT), chạy job ngay (POST), danh sách runs. Dữ liệu/ cấu hình trong thư mục tạm.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createRepos } from '../src/storage/repos.mjs';
import { loadConfig } from '../src/config/index.mjs';
import { startServer } from '../src/server/server.mjs';
import { createOfflineProvider } from '../src/llm/offline.mjs';
import { createAutomationRoutes } from '../src/server/api.mjs';
import { acquireRunLock } from '../src/automation/lock.mjs';

const JSON_H = { 'content-type': 'application/json' };
const RSS = fs.readFileSync(new URL('./fixtures/rss.xml', import.meta.url), 'utf8');
let srv; let repos; let base; let config; let cfgPath; let release; let hit;

const raw = ({ method = 'GET', path: p = '/', headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const u = new URL(base);
  const req = http.request({ host: u.hostname, port: u.port, method, path: p, headers }, (res) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => { const text = Buffer.concat(chunks).toString('utf8'); let json = null; try { json = JSON.parse(text); } catch { /* không JSON */ } resolve({ status: res.statusCode, text, json }); });
  });
  req.on('error', reject);
  if (body) req.write(body);
  req.end();
});
const send = (method, p, b, headers = JSON_H) => raw({ method, path: p, headers, body: typeof b === 'string' ? b : JSON.stringify(b) });

before(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trendmind-aapi-'));
  repos = await createRepos(dir);
  cfgPath = path.join(dir, 'trendmind.config.json');
  fs.writeFileSync(cfgPath, JSON.stringify({ port: 4999, minSample: 7 }));
  config = { ...loadConfig({}, cfgPath), dataDir: dir, knowledgeDir: fs.mkdtempSync(path.join(os.tmpdir(), 'trendmind-aapi-kb-')) };
  await repos.sources.upsert({ id: 'good', type: 'rss', name: 'good', url: 'https://good.example/feed', tier: 2, enabled: true, verified: true, failCount: 0 });
  // http giả: có thể giữ lại bằng cổng `release` để thử khoá đồng thời
  const fake = { get: async () => { hit?.(); if (release) await release; return { status: 200, text: RSS, headers: {}, notModified: false }; } };
  srv = await startServer({ repos, config, knowledgeDir: config.knowledgeDir, port: 0, http: fake, llm: createOfflineProvider(), llmWarnings: ['Cảnh báo thử'], configPath: cfgPath });
  base = srv.url;
});
after(async () => { await srv.close(); });

test('GET /api/settings/schedules: đủ 6 job với cron/enabled/lastRunAt/nextDue; /api/settings có provider thực dùng + cảnh báo + dataDir', async () => {
  const r = await raw({ path: '/api/settings/schedules' });
  assert.equal(r.status, 200);
  assert.equal(Object.keys(r.json.schedules).length, 6);
  const j = r.json.schedules['collect-daily'];
  assert.deepEqual(Object.keys(j).sort(), ['cron', 'enabled', 'lastRunAt', 'nextDue']);
  assert.equal(j.enabled, false); assert.equal(j.lastRunAt, null); assert.ok(Date.parse(j.nextDue) > Date.now() - 1000);
  const s = (await raw({ path: '/api/settings' })).json;
  assert.equal(s.activeProvider, 'offline');
  assert.deepEqual(s.llmWarnings, ['Cảnh báo thử']);
  assert.equal(s.dataDir, config.dataDir);
});

test('PUT: body strict (khoá lạ 400, job lạ 400, trường lạ 400, kiểu sai 400, JSON hỏng 400), CSRF 415/403', async () => {
  const ok = { cron: '0 5 * * *', enabled: true };
  for (const b of [{ schedules: { 'collect-daily': ok }, port: 1 }, { schedules: { 'job-la': ok } }, { schedules: { refresh: { ...ok, x: 1 } } }, { schedules: { refresh: { cron: '0 5 * * *', enabled: 'yes' } } }, { schedules: {} }, { llm: { provider: 'offline' } }, 'không phải json']) {
    assert.equal((await send('PUT', '/api/settings/schedules', b)).status, 400, JSON.stringify(b));
  }
  assert.equal((await send('PUT', '/api/settings/schedules', { schedules: { refresh: ok } }, { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await send('PUT', '/api/settings/schedules', { schedules: { refresh: ok } }, { ...JSON_H, origin: 'http://evil.example' })).status, 403);
  assert.deepEqual(JSON.parse(fs.readFileSync(cfgPath, 'utf8')), { port: 4999, minSample: 7 }); // không đổi gì
});

test('PUT: cron sai -> 422 nêu job, không ghi file, không đổi cấu hình trong bộ nhớ', async () => {
  for (const cron of ['61 * * * *', 'mon', '* * *', '*/0 * * * *']) {
    const r = await send('PUT', '/api/settings/schedules', { schedules: { refresh: { cron, enabled: true }, ideas: { cron: '0 8 * * 1', enabled: true } } });
    assert.equal(r.status, 422, cron);
    assert.match(r.json.error, /refresh/);
  }
  assert.deepEqual(JSON.parse(fs.readFileSync(cfgPath, 'utf8')), { port: 4999, minSample: 7 });
  assert.equal(config.schedules.ideas.enabled, false);
});

test('PUT hợp lệ: ghi trộn vào file (giữ khoá khác), không có khoá bí mật, đọc lại được bằng loadConfig, GET phản ánh', async () => {
  process.env.ANTHROPIC_API_KEY_TEST_GUARD = 'x';
  const r = await send('PUT', '/api/settings/schedules', { schedules: { refresh: { cron: '15 4 * * *', enabled: true } } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.schedules.refresh.cron, '15 4 * * *');
  const file = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  assert.deepEqual(file, { port: 4999, minSample: 7, schedules: { refresh: { cron: '15 4 * * *', enabled: true } } });
  assert.ok(!/key|token|secret/i.test(JSON.stringify(file)));
  const re = loadConfig({}, cfgPath);
  assert.deepEqual(re.schedules.refresh, { cron: '15 4 * * *', enabled: true, maxRetries: 3 });
  assert.equal(re.schedules['collect-daily'].enabled, false);
  assert.equal(re.minSample, 7);
  assert.equal((await raw({ path: '/api/settings/schedules' })).json.schedules.refresh.enabled, true);
  // lưu job thứ hai giữ job thứ nhất
  await send('PUT', '/api/settings/schedules', { schedules: { ideas: { cron: '0 8 * * 1', enabled: false } } });
  const f2 = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  assert.equal(f2.schedules.refresh.cron, '15 4 * * *'); assert.equal(f2.schedules.ideas.cron, '0 8 * * 1');
  assert.deepEqual(fs.readdirSync(path.dirname(cfgPath)).filter((n) => n.endsWith('.tmp') || n.endsWith('.lock')), []);
  delete process.env.ANTHROPIC_API_KEY_TEST_GUARD;
});

test('POST /api/automation/run: body strict (job lạ/khoá lạ 400), CSRF; chạy job -> JobRun và có trong GET runs', async () => {
  assert.equal((await send('POST', '/api/automation/run', { job: 'rm -rf' })).status, 400);
  assert.equal((await send('POST', '/api/automation/run', { job: 'refresh', x: 1 })).status, 400);
  assert.equal((await send('POST', '/api/automation/run', {})).status, 400);
  assert.equal((await send('POST', '/api/automation/run', { job: 'refresh' }, { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await raw({ path: '/api/automation/run' })).status, 405);
  const r = await send('POST', '/api/automation/run', { job: 'report-daily' });
  assert.equal(r.status, 200);
  assert.equal(r.json.job, 'report-daily'); assert.equal(r.json.status, 'ok');
  assert.ok(fs.existsSync(r.json.stats.path));
  const runs = (await raw({ path: '/api/automation/runs?job=report-daily' })).json.runs;
  assert.equal(runs.length, 1); assert.equal(runs[0].id, r.json.id);
  assert.equal((await raw({ path: '/api/automation/runs?job=nope' })).status, 400);
  assert.ok((await raw({ path: '/api/automation/runs' })).json.runs.length >= 1);
  const l = (await raw({ path: '/api/settings/schedules' })).json.schedules['report-daily'];
  assert.ok(l.lastRunAt);
});

test('POST /api/automation/run: chạy đồng thời cùng job -> 409', async () => {
  let open; release = new Promise((res) => { open = res; });
  const started = new Promise((res) => { hit = res; });
  const first = send('POST', '/api/automation/run', { job: 'collect-daily' });
  await started;
  const second = await send('POST', '/api/automation/run', { job: 'collect-daily' });
  assert.equal(second.status, 409);
  const other = await send('POST', '/api/automation/run', { job: 'report-daily' }); // job khác không bị chặn
  assert.equal(other.status, 200);
  open(); release = null; hit = null;
  const done = await first;
  assert.equal(done.status, 200);
  assert.ok(['ok', 'partial'].includes(done.json.status));
  assert.equal((await send('POST', '/api/automation/run', { job: 'collect-daily' })).status, 200); // đã nhả
});

test('POST run khi job đang bị khoá (tiến trình khác, vd run-due) -> 409, không có dòng runs', async () => {
  const rel = await acquireRunLock(path.join(config.dataDir, 'run-ideas.lock'));
  const before = repos.runs.list('ideas').length;
  const r = await send('POST', '/api/automation/run', { job: 'ideas' });
  assert.equal(r.status, 409);
  assert.equal(repos.runs.list('ideas').length, before);
  await rel();
  assert.equal((await send('POST', '/api/automation/run', { job: 'ideas' })).status, 200);
});

test('guard 409 trong bộ nhớ được nhả sau khi runner ném lỗi', async () => {
  const route = createAutomationRoutes({ runner: async () => { throw new Error('nổ'); } }).find((r) => r.method === 'POST');
  const call = () => route.handler({ repos, config, llm: null, knowledgeDir: config.knowledgeDir, body: JSON.stringify({ job: 'refresh' }) });
  await assert.rejects(call, /nổ/);
  await assert.rejects(call, /nổ/); // lần hai vẫn chạy (không bị 409)
});

test('PUT: maxRetries 0-10 được nhận, 11 hoặc -1 bị 400', async () => {
  for (const m of [11, -1, 1.5, 'x']) assert.equal((await send('PUT', '/api/settings/schedules', { schedules: { ideas: { cron: '0 8 * * 1', enabled: false, maxRetries: m } } })).status, 400, String(m));
  assert.equal((await send('PUT', '/api/settings/schedules', { schedules: { ideas: { cron: '0 8 * * 1', enabled: false, maxRetries: 10 } } })).status, 200);
  assert.equal(JSON.parse(fs.readFileSync(cfgPath, 'utf8')).schedules.ideas.maxRetries, 10);
});
