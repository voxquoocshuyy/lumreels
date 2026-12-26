// Test API Performance (publications, metrics, import CSV, analytics). Lumreels giả; dữ liệu FIXTURE trong thư mục tạm.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createRepos } from '../src/storage/repos.mjs';
import { loadConfig, DEFAULTS } from '../src/config/index.mjs';
import { startServer } from '../src/server/server.mjs';
import { registerRoutes, createExportRoutes, createContentRoutes, createSourceRoutes, createResearchRoutes, createScoringRoutes, createPerformanceRoutes } from '../src/server/api.mjs';
import { transition } from '../src/content/approval.mjs';

const NOW = '2026-12-12T00:00:00.000Z';
const LAN = { type: 'human', name: 'Lan' };
const JSON_H = { 'content-type': 'application/json' };
const HDR = 'publicationId,platform,capturedAt,views,reach,avgWatchTimeS,retention,completionRate,likes,comments,shares,saves,followersGained';
let srv; let repos; let base; let realFetch; let fetchCalls = 0;

function raw({ method = 'GET', path: p = '/', headers = {}, body } = {}) {
  const u = new URL(base);
  return new Promise((resolve, reject) => {
    const req = http.request({ host: u.hostname, port: u.port, method, path: p, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => { const text = Buffer.concat(chunks).toString('utf8'); let json = null; try { json = JSON.parse(text); } catch { /* không phải JSON */ } resolve({ status: res.statusCode, text, json }); });
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}
const post = (p, b, h = JSON_H) => raw({ method: 'POST', path: p, headers: h, body: typeof b === 'string' ? b : JSON.stringify(b ?? {}) });
const get = (p) => raw({ path: p });
const goodScript = (id, over = {}) => ({
  id, topicId: 'topic_x', status: 'draft', schemaVersion: 1, series: 'ai-radar', hook3s: 'AI agent đang thay đổi cách làm việc',
  script30: 'AI agent đang thay đổi cách làm việc. Nhà cung cấp công bố tỷ lệ chấp nhận tăng 40% trong quý. Theo dõi để xem tiếp.',
  script45: 'AI agent đang thay đổi cách làm việc. Nhà cung cấp công bố tỷ lệ chấp nhận tăng 40% trong quý. Theo dõi để xem tiếp.',
  script60: 'AI agent đang thay đổi cách làm việc. Nhà cung cấp công bố tỷ lệ chấp nhận tăng 40% trong quý. Theo dõi để xem tiếp.',
  voiceover: 'AI agent đang thay đổi cách làm việc.', caption: 'AI agent tăng 40%.', cta: 'Theo dõi để xem tiếp.', hashtags: ['#AIagent'], visuals: ['Chữ lớn'],
  platformVariants: { youtubeShorts: { caption: 'a' }, facebookReels: { caption: 'a' }, instagramReels: { caption: 'a' } }, citations: ['clm_a'], ...over,
});
async function toStatus(id, to, over) {
  await repos.scripts.upsert(goodScript(id, over));
  const path_ = ['pending_approval', 'approved', 'exported'];
  for (const s of path_.slice(0, path_.indexOf(to) + 1)) await transition(repos, id, s, LAN, { bannedWords: DEFAULTS.bannedWords, now: () => NOW, ...(s === 'exported' ? { reason: 'x', patchExtra: { jobId: `job_${id}` }, auditExtra: { jobId: `job_${id}`, templateId: '001', durationS: 45 } } : {}) });
}

before(async () => {
  repos = await createRepos(fs.mkdtempSync(path.join(os.tmpdir(), 'trendmind-papi-')));
  await repos.topics.upsert({ id: 'topic_x', category: 'ai-agents', slug: 'x', title: 'Fixture', status: 'approved' });
  await repos.documents.add({ id: 'doc_x', sourceId: 's', url: 'https://example.com/a', title: 'Fixture doc', publishedAt: NOW, updatedAt: null, retrievedAt: NOW, topicIds: ['topic_x'] });
  await repos.claims.add({ id: 'clm_a', topicId: 'topic_x', text: 'Nhà cung cấp công bố tỷ lệ chấp nhận tăng 40% trong quý.', kind: 'company_announcement', confidence: 'medium', createdAt: NOW, evidence: [{ documentId: 'doc_x', quote: 'adoption rose 40% in the quarter' }] });
  await toStatus('ex1', 'exported'); // đã xuất (audit có durationS 45)
  await toStatus('ex2', 'exported', { demo: true });
  await toStatus('ap1', 'approved');
  await repos.scripts.upsert(goodScript('dr1'));
  srv = await startServer({ repos, config: loadConfig({}, '/nonexistent.json'), knowledgeDir: fs.mkdtempSync(path.join(os.tmpdir(), 'trendmind-papi-kb-')), port: 0 });
  base = srv.url;
  realFetch = globalThis.fetch;
  globalThis.fetch = (...a) => { fetchCalls++; return realFetch(...a); }; // URL bài đăng KHÔNG bao giờ được fetch (test dùng http.request nên không đếm nhầm)
});
after(async () => { globalThis.fetch = realFetch; await srv.close(); });

const pubBody = (over = {}) => ({ scriptId: 'ex1', platform: 'youtube_shorts', publishedAt: '2026-12-10T08:00:00Z', url: 'https://youtube.com/shorts/abc', ...over });

test('POST /api/publications: CSRF 415, body strict 400, 404 script lạ, 409 script chưa exported', async () => {
  assert.equal((await post('/api/publications', pubBody(), { 'content-type': 'text/plain' })).status, 415);
  for (const b of [{}, pubBody({ extra: 1 }), pubBody({ platform: 'tiktok' }), pubBody({ url: 'javascript:alert(1)' }), pubBody({ url: 'ftp://x.y/z' }), pubBody({ url: 'https://u:p@x.y/' }), pubBody({ publishedAt: 'hôm qua' }), pubBody({ publishedAt: undefined }), pubBody({ durationS: 20 }), pubBody({ demo: false }), pubBody({ id: 'x' })]) {
    assert.equal((await post('/api/publications', b)).status, 400, JSON.stringify(b));
  }
  assert.equal((await post('/api/publications', '{bad')).status, 400);
  assert.equal((await post('/api/publications', pubBody({ scriptId: 'nope' }))).status, 404);
  for (const id of ['ap1', 'dr1']) assert.equal((await post('/api/publications', pubBody({ scriptId: id }))).status, 409, id);
  assert.equal(repos.publications.list().length, 0);
});

test('POST /api/publications: tạo bản ghi (demo kế thừa từ script, durationS lấy từ audit export), không fetch URL, lặp -> 409', async () => {
  const before_ = fetchCalls;
  const r = await post('/api/publications', pubBody({ url: 'http://127.0.0.1:1/never-fetched', notes: 'đăng thủ công' }));
  assert.equal(r.status, 201);
  assert.match(r.json.id, /^pub_/);
  assert.equal(r.json.durationS, 45);
  assert.equal(r.json.demo, false);
  assert.equal(r.json.publishedAt, '2026-12-10T08:00:00.000Z');
  assert.equal(fetchCalls, before_);
  const d = await post('/api/publications', pubBody({ scriptId: 'ex2', platform: 'facebook_reels', durationS: 30, url: undefined }));
  assert.equal(d.status, 201); assert.equal(d.json.demo, true); assert.equal(d.json.durationS, 30);
  assert.equal((await post('/api/publications', pubBody({ url: 'http://127.0.0.1:1/never-fetched' }))).status, 409);
  const list = await get('/api/publications');
  assert.equal(list.status, 200);
  assert.equal(list.json.publications.length, 2);
  const one = list.json.publications.find((p) => p.id === r.json.id);
  assert.equal(one.script.id, 'ex1'); assert.equal(one.metricCount, 0); assert.equal(one.latestMetric, null);
  globalThis.__pubA = r.json.id; globalThis.__pubB = d.json.id;
});

test('POST /api/metrics: validate cùng schema, 404/422/409, nhập lại giống hệt = duplicate, khác giá trị = conflict', async () => {
  const id = globalThis.__pubA;
  const ok = { publicationId: id, platform: 'youtube_shorts', capturedAt: '2026-12-11', views: 100, retention: 40, completionRate: 0.3 };
  assert.equal((await post('/api/metrics', ok, { 'content-type': 'text/plain' })).status, 415);
  for (const b of [{}, { ...ok, views: -1 }, { ...ok, views: 'abc' }, { ...ok, extra: 1 }, { ...ok, source: 'csv' }, { ...ok, retention: 150 }, { ...ok, capturedAt: 'x' }, { ...ok, platform: 'tiktok' }, { ...ok, views: 1.5 }]) {
    assert.equal((await post('/api/metrics', b)).status, 400, JSON.stringify(b));
  }
  assert.equal((await post('/api/metrics', { ...ok, publicationId: 'nope' })).status, 404);
  assert.equal((await post('/api/metrics', { ...ok, platform: 'facebook_reels' })).status, 422);
  const a = await post('/api/metrics', ok);
  assert.equal(a.status, 201); assert.equal(a.json.status, 'added'); assert.equal(a.json.metric.retention, 0.4); assert.equal(a.json.metric.source, 'manual'); assert.equal(a.json.metric.reach, null);
  const b = await post('/api/metrics', ok);
  assert.equal(b.status, 200); assert.equal(b.json.status, 'duplicate');
  const c = await post('/api/metrics', { ...ok, views: 101 });
  assert.equal(c.status, 409); assert.equal(c.json.code, 'conflict');
  const q = await get(`/api/metrics?publicationId=${id}`);
  assert.equal(q.json.metrics.length, 1);
  assert.equal((await get('/api/metrics?publicationId=nope')).status, 404);
});

test('POST /api/metrics/import: strict body, 415, size cap 413, lỗi theo dòng, idempotent', async () => {
  const id = globalThis.__pubA; const id2 = globalThis.__pubB;
  const csv = [HDR, `${id},youtube_shorts,2026-12-12,200,150,8,0.5,0.4,1,1,1,1,1`, `${id2},facebook_reels,2026-12-12,300,,7,0.45,0.35,1,1,1,1,1`, `${id},youtube_shorts,2026-12-13,abc,1,1,1,1,1,1,1,1,1`, `zzz,youtube_shorts,2026-12-12,1,1,1,0.1,0.1,1,1,1,1,1`].join('\r\n');
  assert.equal((await post('/api/metrics/import', { csv }, { 'content-type': 'text/plain' })).status, 415);
  for (const b of [{}, { csv: 5 }, { csv: '' }, { csv, extra: 1 }, [csv], 'x']) assert.equal((await post('/api/metrics/import', b)).status, 400, JSON.stringify(b));
  assert.equal((await post('/api/metrics/import', '{bad')).status, 400);
  const r = await post('/api/metrics/import', { csv });
  assert.equal(r.status, 200);
  assert.equal(r.json.imported, 2); assert.equal(r.json.skipped, 0);
  assert.deepEqual(r.json.errors.map((e) => [e.line, e.code]), [[4, 'invalid_row'], [5, 'unknown_publication']]);
  const again = await post('/api/metrics/import', { csv });
  assert.equal(again.json.imported, 0); assert.equal(again.json.skipped, 2);
  const big = await post('/api/metrics/import', { csv: 'a'.repeat(1024 * 1024 + 10) });
  assert.equal(big.status, 413);
  const hostile = await post('/api/metrics/import', { csv: '"'.repeat(400 * 1024) });
  assert.equal(hostile.status, 200);
  assert.equal(hostile.json.imported, 0);
});

test('GET /api/analytics: báo cáo + khuyến nghị (advisory), insufficient_data với mẫu nhỏ, lọc platform/series, 400 tham số sai', async () => {
  const r = await get('/api/analytics');
  assert.equal(r.status, 200);
  assert.equal(r.json.report.sampleSize, 2);
  assert.ok(r.json.report.warnings.includes('insufficient_data'));
  assert.ok(r.json.report.warnings.includes('includes_demo'));
  assert.equal(r.json.recommendations.length, 1);
  assert.equal(r.json.recommendations[0].strength, 'weak');
  assert.match(r.json.note, /không tự (động )?(đổi|thay)/i);
  assert.ok(!/NaN|Infinity/.test(r.text));
  const yt = await get('/api/analytics?platform=youtube_shorts');
  assert.equal(yt.json.report.sampleSize, 1);
  const demoOnly = await get('/api/analytics?platform=facebook_reels');
  assert.equal(demoOnly.json.report.demo, true);
  assert.equal((await get('/api/analytics?series=zzz')).json.report.sampleSize, 0);
  // B7: lọc không làm chỉ số của publication bị lọc ra thành orphan_metrics
  assert.ok(!yt.json.report.warnings.includes('orphan_metrics'));
  assert.ok(!(await get('/api/analytics?series=zzz')).json.report.warnings.includes('orphan_metrics'));
  assert.equal((await get('/api/analytics?platform=tiktok')).status, 400);
});

test('không có route đăng bài tự động; mọi route ghi mới đều nằm sau CSRF', async () => {
  const routes = registerRoutes([...createSourceRoutes({}), ...createResearchRoutes(), ...createScoringRoutes(), ...createContentRoutes(), ...createExportRoutes({}), ...createPerformanceRoutes()]);
  for (const r of routes) assert.ok(!/publish(?!ations)|post-to|autopost|upload/i.test(r.pattern), r.pattern);
  assert.equal(routes.filter((r) => r.pattern.startsWith('/api/publications') && r.method !== 'GET' && r.method !== 'POST').length, 0);
  assert.equal((await raw({ method: 'DELETE', path: '/api/publications/x', headers: JSON_H })).status, 405);
  assert.equal((await post('/api/metrics/import', { csv: 'x' }, { 'content-type': 'application/json', origin: 'http://evil.example' })).status, 403);
});
