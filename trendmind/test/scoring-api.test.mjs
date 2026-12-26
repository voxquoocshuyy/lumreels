import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createRepos } from '../src/storage/repos.mjs';
import { loadConfig } from '../src/config/index.mjs';
import { startServer } from '../src/server/server.mjs';
import { loadSeed } from '../src/seed.mjs';
import { computeScore } from '../src/scoring/engine.mjs';

const JSON_H = { 'content-type': 'application/json' };
let srv; let repos; let base; let config;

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
const post = (p, b, headers = JSON_H) => raw({ method: 'POST', path: p, headers, body: typeof b === 'string' ? b : JSON.stringify(b) });

before(async () => {
  repos = await createRepos(fs.mkdtempSync(path.join(os.tmpdir(), 'trendmind-sapi-')));
  await loadSeed(repos);
  for (const t of repos.topics.list()) await repos.topics.upsert({ ...t, status: 'approved' }); // seed là 'new'
  config = loadConfig({}, '/nonexistent.json');
  srv = await startServer({ repos, config, knowledgeDir: fs.mkdtempSync(path.join(os.tmpdir(), 'trendmind-sapi-kb-')), port: 0 });
  base = srv.url;
});
after(async () => { await srv.close(); });

test('GET /api/radar trước khi chấm: các nhóm rỗng, unscored = số chủ đề', async () => {
  const r = await raw({ path: '/api/radar' });
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.json.buckets), ['trending_now', 'emerging', 'long_term', 'unclassified']);
  assert.ok(Object.values(r.json.buckets).every((a) => a.length === 0));
  assert.equal(r.json.unscored, 6);
});

test('POST /api/radar/score: CSRF content-type 415, body lạ 400, JSON hỏng 400, topic lạ 404', async () => {
  assert.equal((await post('/api/radar/score', {}, { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await post('/api/radar/score', { evil: 1 })).status, 400);
  assert.equal((await post('/api/radar/score', 'không phải json')).status, 400);
  assert.equal((await post('/api/radar/score', { topicId: 'zz' })).status, 404);
  assert.equal((await post('/api/radar/score', {}, { ...JSON_H, origin: 'http://evil.example' })).status, 403);
  assert.equal(repos.scores.history('topic_demo_1').length, 0);
  assert.equal((await raw({ method: 'GET', path: '/api/radar/score' })).status, 405);
});

test('POST /api/radar/score {topicId} chấm một chủ đề; không body topicId chấm tất cả', async () => {
  const one = await post('/api/radar/score', { topicId: 'topic_demo_1' });
  assert.equal(one.status, 200);
  assert.equal(one.json.scored.length, 1);
  assert.equal(one.json.scored[0].topicId, 'topic_demo_1');
  assert.equal(one.json.scored[0].demo, true);
  assert.equal(repos.scores.history('topic_demo_1').length, 1);
  const all = await post('/api/radar/score', {});
  assert.equal(all.status, 200);
  assert.equal(all.json.scored.length, 6);
  assert.equal(repos.scores.history('topic_demo_1').length, 2); // append-only
  assert.equal(repos.scores.history('topic_demo_2').length, 1);
});

test('GET /api/radar nhóm theo bucket, tổng tính lại từ thành phần hiệu lực, evidence là tài liệu nhẹ', async () => {
  const r = await raw({ path: '/api/radar' });
  const cards = Object.values(r.json.buckets).flat();
  assert.equal(cards.length, 6);
  assert.equal(r.json.unscored, 0);
  for (const c of cards) {
    assert.equal(c.total, computeScore(c.components, config.scoring.weights));
    assert.ok(c.rationale.length > 0);
    assert.equal(c.demo, true);
    assert.equal(c.adjusted, false);
    assert.ok(['low', 'medium', 'high'].includes(c.confidence));
    assert.ok(c.evidence.length >= 1);
    assert.deepEqual(Object.keys(c.evidence[0]).sort(), ['demo', 'id', 'publishedAt', 'publisher', 'retrievedAt', 'title', 'url']);
  }
  for (const [b, list] of Object.entries(r.json.buckets)) assert.ok(list.every((c) => c.bucket === b));
});

test('GET /api/topics/:id/scores: lịch sử + điều chỉnh; 404 topic lạ', async () => {
  const r = await raw({ path: '/api/topics/topic_demo_1/scores' });
  assert.equal(r.status, 200);
  assert.equal(r.json.scores.length, 2);
  assert.ok(r.json.scores[0].computedAt <= r.json.scores[1].computedAt);
  assert.deepEqual(r.json.adjustments, []);
  assert.equal((await raw({ path: '/api/topics/zz/scores' })).status, 404);
});

test('POST /api/topics/:id/adjust: lý do bắt buộc, body strict, topic lạ 404, CSRF, thành công 201', async () => {
  const url = '/api/topics/topic_demo_1/adjust';
  const ok = { component: 'viral', value: 12, reason: 'Ít tương tác thực tế' };
  assert.equal((await post(url, ok, { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await post(url, { ...ok, reason: '' })).status, 400);
  assert.equal((await post(url, { ...ok, reason: '   ' })).status, 400);
  assert.equal((await post(url, { component: 'viral', value: 12 })).status, 400);
  assert.equal((await post(url, { ...ok, value: 101 })).status, 400);
  assert.equal((await post(url, { ...ok, value: '12' })).status, 400);
  assert.equal((await post(url, { ...ok, component: 'x' })).status, 400);
  assert.equal((await post(url, { ...ok, extra: 1 })).status, 400);
  assert.equal((await post('/api/topics/zz/adjust', ok)).status, 404);
  assert.equal(repos.adjustments.byTopic('topic_demo_1').length, 0);
  const r = await post(url, ok);
  assert.equal(r.status, 201);
  assert.equal(r.json.adjustment.value, 12);
  assert.equal(r.json.effective.components.viral, 12);
  assert.equal(r.json.effective.total, computeScore(r.json.effective.components, config.scoring.weights));
  assert.equal(repos.scores.history('topic_demo_1').length, 2); // lịch sử không đổi
});

test('sau adjust: radar đánh dấu adjusted và dùng thành phần hiệu lực; lịch sử điểm vẫn nguyên', async () => {
  const r = await raw({ path: '/api/radar' });
  const card = Object.values(r.json.buckets).flat().find((c) => c.topicId === 'topic_demo_1');
  assert.equal(card.adjusted, true);
  assert.equal(card.components.viral, 12);
  assert.equal(card.adjustments[0].reason, 'Ít tương tác thực tế');
  const orig = repos.scores.history('topic_demo_1').at(-1);
  assert.notEqual(orig.components.viral, 12);
  assert.equal(card.total, computeScore({ ...orig.components, viral: 12 }, config.scoring.weights));
  const h = await raw({ path: '/api/topics/topic_demo_1/scores' });
  assert.equal(h.json.adjustments.length, 1);
});

test('adjust chủ đề chưa có điểm -> 409', async () => {
  await repos.topics.upsert({ id: 'topic_new', category: 'ai-agents', slug: 'tn', title: 'Mới', status: 'approved' });
  assert.equal((await post('/api/topics/topic_new/adjust', { component: 'viral', value: 1, reason: 'x' })).status, 409);
});

test('POST /api/radar/score: chạy đồng thời -> 409, khoá nhả sau khi xong', async () => {
  let release; const gate = new Promise((r) => { release = r; });
  const slow = { name: 'slow', async complete(a) { await gate; return createOffline().complete(a); } };
  const { createOfflineProvider } = await import('../src/llm/offline.mjs');
  function createOffline() { return createOfflineProvider(); }
  const s2 = await startServer({ repos, config, knowledgeDir: fs.mkdtempSync(path.join(os.tmpdir(), 'trendmind-sapi-kb-')), port: 0, llm: slow });
  const u = new URL(s2.url);
  const call = () => new Promise((resolve, reject) => {
    const req = http.request({ host: u.hostname, port: u.port, method: 'POST', path: '/api/radar/score', headers: JSON_H }, (res) => {
      const ch = []; res.on('data', (c) => ch.push(c)); res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(Buffer.concat(ch).toString()) }));
    });
    req.on('error', reject); req.end(JSON.stringify({ topicId: 'topic_demo_2' }));
  });
  try {
    const first = call();
    await new Promise((r) => setTimeout(r, 100));
    assert.equal((await call()).status, 409);
    release();
    assert.equal((await first).status, 200);
    assert.equal((await call()).status, 200);
  } finally { release(); await s2.close(); }
});

test('GET /api/radar: một chủ đề hỏng -> vào errors, các chủ đề khác vẫn hiển thị', async () => {
  const bad = { ...repos, scores: { ...repos.scores, history: (id) => { if (id === 'topic_demo_3') throw new Error('dữ liệu hỏng'); return repos.scores.history(id); } } };
  const s2 = await startServer({ repos: bad, config, knowledgeDir: fs.mkdtempSync(path.join(os.tmpdir(), 'trendmind-sapi-kb-')), port: 0 });
  try {
    const u = new URL(s2.url);
    const r = await new Promise((resolve, reject) => http.get({ host: u.hostname, port: u.port, path: '/api/radar' }, (res) => { const ch = []; res.on('data', (c) => ch.push(c)); res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(Buffer.concat(ch).toString()) })); }).on('error', reject));
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.errors.map((e) => e.topicId), ['topic_demo_3']);
    assert.match(r.json.errors[0].error, /dữ liệu hỏng/);
    assert.ok(Object.values(r.json.buckets).flat().length >= 5);
  } finally { await s2.close(); }
});

test('GET /api/radar bình thường: errors là mảng rỗng', async () => {
  const r = await raw({ path: '/api/radar' });
  assert.deepEqual(r.json.errors, []);
});
