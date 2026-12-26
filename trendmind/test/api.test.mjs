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
import { writeResearchDoc } from '../src/kb/kb.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'trendmind-api-'));
const NOW = '2026-12-12T00:00:00.000Z';

let srv; let repos; let knowledgeDir; let base;
const cfgEnv = { ANTHROPIC_API_KEY: 'secret123', GITHUB_TOKEN: 'ghp_secret456' };

// Gửi request thô để kiểm soát Host header / path chưa chuẩn hoá.
function raw({ method = 'GET', path: p = '/', headers = {}, body } = {}) {
  const u = new URL(base);
  return new Promise((resolve, reject) => {
    const req = http.request({ host: u.hostname, port: u.port, method, path: p, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}
const getJson = async (p) => { const r = await raw({ path: p }); return { ...r, json: JSON.parse(r.text) }; };

before(async () => {
  repos = await createRepos(tmp());
  knowledgeDir = tmp();
  await loadSeed(repos);
  srv = await startServer({ repos, config: loadConfig(cfgEnv, '/nonexistent.json'), knowledgeDir, port: 0 });
  base = srv.url;
});
after(async () => { await srv.close(); });

test('url bind 127.0.0.1', () => assert.match(srv.url, /^http:\/\/127\.0\.0\.1:\d+$/));

test('Host lạ -> 403, localhost và 127.0.0.1 (có port) -> 200', async () => {
  assert.equal((await raw({ path: '/api/topics', headers: { Host: 'evil.com' } })).status, 403);
  assert.equal((await raw({ path: '/api/topics', headers: { Host: 'evil.com:4500' } })).status, 403);
  assert.equal((await raw({ path: '/api/topics', headers: { Host: 'localhost:1234' } })).status, 200);
  assert.equal((await raw({ path: '/api/topics', headers: { Host: '127.0.0.1' } })).status, 200);
});

test('/api/topics có demo:true sau loadSeed, kèm latestScore null và claimCount', async () => {
  const { json } = await getJson('/api/topics');
  assert.equal(json.length, 6);
  assert.ok(json.every((t) => t.demo === true));
  assert.ok(json.every((t) => t.latestScore === null));
  assert.ok(json.reduce((a, t) => a + t.claimCount, 0) >= 12);
});

test('loadSeed idempotent', async () => {
  const before = { s: repos.sources.list().length, d: repos.documents.list().length, t: repos.topics.list().length, c: repos.topics.list().flatMap((t) => repos.claims.byTopic(t.id)).length };
  const r = await loadSeed(repos);
  assert.deepEqual(r, { sources: 0, documents: 0, topics: 0, claims: 0 });
  assert.equal(repos.sources.list().length, before.s);
  assert.equal(repos.documents.list().length, before.d);
  assert.equal(repos.topics.list().length, before.t);
  assert.equal(repos.topics.list().flatMap((t) => repos.claims.byTopic(t.id)).length, before.c);
});

test('seed: chỉ HN/arXiv/GitHub verified; mọi bản ghi demo; tài liệu rõ là giả', () => {
  const verified = repos.sources.list().filter((s) => s.verified).map((s) => s.id).sort();
  assert.equal(verified.length, 3);
  assert.ok(repos.sources.list().every((s) => s.demo === true));
  for (const d of repos.documents.list()) {
    assert.equal(d.demo, true);
    assert.match(d.title, /^\[DEMO\]/);
    assert.match(d.url, /^https:\/\/example\.com\//);
  }
  const kinds = new Set(repos.topics.list().flatMap((t) => repos.claims.byTopic(t.id)).map((c) => c.kind));
  assert.ok(kinds.size >= 5);
});

test('/api/topics/:id gồm claims + evidence resolve + score history + research doc', async () => {
  const topic = repos.topics.list()[0];
  await repos.scores.append({
    topicId: topic.id, computedAt: NOW, configVersion: '1', total: 50, bucket: 'unclassified', confidence: 'low', rationale: 'fixture',
    components: { momentum: 1, growth: 1, business: 1, viral: 1, differentiation: 1, credibility: 1 },
  });
  const { status, json } = await getJson(`/api/topics/${topic.id}`);
  assert.equal(status, 200);
  assert.equal(json.topic.id, topic.id);
  assert.ok(json.claims.length >= 1);
  const withEv = json.claims.find((c) => c.evidence.length);
  assert.ok(withEv.evidence[0].document.url.startsWith('https://example.com/'));
  assert.ok('title' in withEv.evidence[0].document && 'retrievedAt' in withEv.evidence[0].document);
  assert.equal(json.scoreHistory.length, 1);
  assert.equal(json.researchDoc, null);
  const list = (await getJson('/api/topics')).json.find((t) => t.id === topic.id);
  assert.equal(list.latestScore.total, 50);

  await writeResearchDoc(knowledgeDir, topic.category, topic.slug, {
    topicId: topic.id, category: topic.category, slug: topic.slug, title: 'Fixture doc', researchQuestion: 'q?',
    sections: {}, claims: [], documents: [], lastUpdated: NOW,
  });
  const again = (await getJson(`/api/topics/${topic.id}`)).json;
  assert.equal(again.researchDoc.meta.title, 'Fixture doc');
  const lib = (await getJson('/api/library')).json;
  assert.equal(lib.docs.length, 1);
  assert.deepEqual(lib.errors, []);
});

test('/api/overview', async () => {
  const { json } = await getJson('/api/overview');
  assert.equal(json.counts.sources, 6);
  assert.equal(json.counts.documents, 10);
  assert.equal(json.counts.topics, 6);
  assert.ok(json.counts.claims >= 12);
  assert.equal(json.counts.scripts, 0);
  assert.equal(json.demo, true);
  assert.ok(Array.isArray(json.topScores) && Array.isArray(json.latestRuns));
});

test('/api/sources có docCount', async () => {
  const { json } = await getJson('/api/sources');
  assert.equal(json.length, 6);
  assert.equal(json.reduce((a, s) => a + s.docCount, 0), 10);
});

test('/api/settings không lộ khoá', async () => {
  const r = await getJson('/api/settings');
  assert.equal(r.status, 200);
  assert.equal(r.json.hasApiKey, true);
  assert.ok(!r.text.includes('secret123'));
  assert.ok(!r.text.includes('ghp_secret456'));
  assert.ok(r.json.weights && r.json.schedules && r.json.provider);
});

test('404 JSON cho topic và route API lạ', async () => {
  for (const p of ['/api/topics/unknown', '/api/nope']) {
    const r = await raw({ path: p });
    assert.equal(r.status, 404);
    assert.match(r.headers['content-type'], /application\/json/);
    assert.ok(JSON.parse(r.text).error);
  }
});

test('method không hỗ trợ -> 405, DELETE -> 405, POST vào route chỉ GET -> 405', async () => {
  assert.equal((await raw({ method: 'DELETE', path: '/api/topics' })).status, 405);
  assert.equal((await raw({ method: 'POST', path: '/api/topics', body: '{}' })).status, 405);
  assert.equal((await raw({ method: 'POST', path: '/index.html', body: '{}' })).status, 405);
});

test('body > 1MB -> 413', async () => {
  const r = await raw({ method: 'POST', path: '/api/topics', headers: { 'content-type': 'application/json' }, body: 'x'.repeat(1024 * 1024 + 10) }).catch((e) => ({ status: e.code }));
  assert.ok(r.status === 413 || r.status === 'ECONNRESET' || r.status === 'EPIPE', String(r.status));
});

test('static: index.html, app.js, style.css đúng content-type', async () => {
  const idx = await raw({ path: '/' });
  assert.equal(idx.status, 200);
  assert.match(idx.headers['content-type'], /text\/html/);
  assert.match(idx.text, /app\.js/);
  const js = await raw({ path: '/app.js' });
  assert.match(js.headers['content-type'], /javascript/);
  const css = await raw({ path: '/style.css' });
  assert.match(css.headers['content-type'], /text\/css/);
  assert.equal(idx.headers['x-content-type-options'], 'nosniff');
});

test('static: path traversal bị chặn', async () => {
  for (const p of ['/../../package.json', '/..%2f..%2fpackage.json', '/%2e%2e/%2e%2e/package.json', '/..\\..\\package.json', '/%00']) {
    const r = await raw({ path: p });
    assert.ok([400, 403, 404].includes(r.status), `${p} -> ${r.status}`);
    assert.ok(!r.text.includes('"name"'), p);
  }
});

test('UI: 11 màn trong sidebar, placeholder, phím tắt, nhãn DEMO', async () => {
  const js = (await raw({ path: '/app.js' })).text;
  for (const s of ['#/overview', '#/library', '#/sources', '#/settings', '#/topics']) assert.ok(js.includes(s), s);
  assert.ok(js.includes('Chưa có (milestone sau)'));
  assert.ok(js.includes('DEMO'));
  assert.ok(js.includes('noopener noreferrer'));
  assert.equal((js.match(/screen: '/g) || []).length, 11);
});

test('XSS: JSON nguyên văn, app.js không dùng API chèn HTML', async () => {
  const evil = '<script>alert(1)</script>';
  await repos.topics.upsert({ id: 'topic_xss', category: 'ai-agents', slug: 'xss-test', title: evil, status: 'new' });
  const { json } = await getJson('/api/topics/topic_xss');
  assert.equal(json.topic.title, evil);
  const js = (await raw({ path: '/app.js' })).text;
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/.test(js));
});

// ---------- Task 9: research API ----------
const JSON_H = { 'content-type': 'application/json' };
const postRun = (b, headers = JSON_H) => raw({ method: 'POST', path: '/api/research/run', headers, body: typeof b === 'string' ? b : JSON.stringify(b) });

test('POST /api/research/run: offline mặc định chạy deep trên chủ đề seed, GET runs liệt kê', async () => {
  const r = await postRun({ workflow: 'deep', topicId: 'topic_demo_2' });
  assert.equal(r.status, 200, r.text);
  const j = JSON.parse(r.text);
  assert.equal(j.provider, 'offline');
  assert.equal(j.status, 'ok');
  assert.ok(j.accepted >= 1);
  assert.ok(Array.isArray(j.rejections) && Array.isArray(j.warnings));
  const runs = JSON.parse((await raw({ path: '/api/research/runs?topicId=topic_demo_2' })).text);
  assert.equal(runs.provider, 'offline');
  assert.ok(runs.workflows.includes('forecast'));
  assert.equal(runs.runs[0].job, 'research:deep');
  assert.equal(runs.runs[0].stats.topicId, 'topic_demo_2');
  const none = JSON.parse((await raw({ path: '/api/research/runs?topicId=khong-co' })).text);
  assert.deepEqual(none.runs, []);
  // forecast offline: lỗi trung thực nhưng vẫn 200 kèm error
  const f = JSON.parse((await postRun({ workflow: 'forecast', topicId: 'topic_demo_2' })).text);
  assert.match(f.error, /offline không hỗ trợ/);
});

test('POST /api/research/run: CSRF content-type, workflow lạ 400, topic lạ 404, body lạ 400', async () => {
  assert.equal((await postRun({ workflow: 'deep', topicId: 'topic_demo_1' }, { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await postRun({ workflow: 'deep', topicId: 'topic_demo_1' }, { ...JSON_H, origin: 'http://evil.com' })).status, 403);
  assert.equal((await postRun({ workflow: 'khong-co', topicId: 'topic_demo_1' })).status, 400);
  assert.equal((await postRun({ workflow: 'deep', topicId: 'topic_demo_1', extra: 1 })).status, 400);
  assert.equal((await postRun({ workflow: 'deep' })).status, 400);
  assert.equal((await postRun({ workflow: 'deep', topicId: 'khong-co' })).status, 404);
  assert.equal((await postRun('không phải json')).status, 400);
  assert.equal((await raw({ method: 'POST', path: '/api/research/runs', headers: JSON_H, body: '{}' })).status, 405);
});

test('POST /api/research/run: chạy đồng thời cùng chủ đề -> 409, chủ đề khác vẫn chạy', async () => {
  let release; const gate = new Promise((r) => { release = r; });
  let entered; const started = new Promise((r) => { entered = r; });
  const llm = { name: 'slow', async complete() { entered(); await gate; return { data: { claims: [] }, usage: { inTokens: 0, outTokens: 0, costUsd: null } }; } };
  const s2 = await startServer({ repos, config: loadConfig(cfgEnv, '/nonexistent.json'), knowledgeDir, port: 0, llm, llmWarnings: ['cảnh báo thử'] });
  const u = new URL(s2.url);
  const call = (topicId) => new Promise((resolve, reject) => {
    const req = http.request({ host: u.hostname, port: u.port, method: 'POST', path: '/api/research/run', headers: JSON_H }, (res) => {
      const ch = []; res.on('data', (c) => ch.push(c)); res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(Buffer.concat(ch).toString()) }));
    });
    req.on('error', reject); req.end(JSON.stringify({ workflow: 'deep', topicId }));
  });
  try {
    const first = call('topic_demo_3');
    await started;
    const second = await call('topic_demo_3');
    assert.equal(second.status, 409);
    release();
    const f = await first;
    assert.equal(f.status, 200);
    assert.deepEqual(f.json.warnings, ['cảnh báo thử']);
    assert.equal(f.json.provider, 'slow');
    assert.equal((await call('topic_demo_3')).status, 200, 'khoá được nhả sau khi xong');
  } finally { release(); await s2.close(); }
});

test('POST /api/research/run: khoá 409 được nhả sau khi LLM ném lỗi hoặc claim bị từ chối', async () => {
  let mode = 'throw';
  const llm = { name: 'flaky', async complete() {
    if (mode === 'throw') throw new Error('mạng chết');
    return { data: { claims: [{ text: 'bịa', kind: 'verified_fact', confidence: 'high' }] }, usage: { inTokens: 0, outTokens: 0, costUsd: null } };
  } };
  const s2 = await startServer({ repos, config: loadConfig(cfgEnv, '/nonexistent.json'), knowledgeDir, port: 0, llm });
  const u = new URL(s2.url);
  const call = () => new Promise((resolve, reject) => {
    const req = http.request({ host: u.hostname, port: u.port, method: 'POST', path: '/api/research/run', headers: JSON_H }, (res) => {
      const ch = []; res.on('data', (c) => ch.push(c)); res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(Buffer.concat(ch).toString()) }));
    });
    req.on('error', reject); req.end(JSON.stringify({ workflow: 'deep', topicId: 'topic_demo_4' }));
  });
  try {
    const a = await call();
    assert.equal(a.status, 200); assert.match(a.json.error, /mạng chết/);
    mode = 'reject';
    const b = await call();
    assert.equal(b.status, 200); assert.equal(b.json.rejected, 1);
    assert.equal((await call()).status, 200);
  } finally { await s2.close(); }
});
