// Duyệt chủ đề: cổng người duyệt (API + CLI) và research-weekly chỉ nhặt chủ đề approved. Dữ liệu FIXTURE trong thư mục tạm.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createRepos } from '../src/storage/repos.mjs';
import { loadConfig } from '../src/config/index.mjs';
import { startServer } from '../src/server/server.mjs';
import { runJob } from '../src/automation/jobs.mjs';
import { createOfflineProvider } from '../src/llm/offline.mjs';
import { approveTopic } from '../src/content/approval.mjs';
import { TopicSchema } from '../src/storage/schemas.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const T = (over = {}) => ({ id: 'topic_fx', category: 'ai-agents', slug: 'fx', title: 'Chủ đề fixture', status: 'proposed', ...over });
const DOC = { sourceId: 's1', url: 'https://fixture.example/a', title: 'Fixture A', publishedAt: null, updatedAt: null, retrievedAt: '2026-12-12T00:00:00.000Z', topicIds: ['topic_fx'], excerpt: 'Một câu trích đủ dài để làm bằng chứng cho claim.' };

test('Topic.status là enum new|proposed|approved|archived', () => {
  for (const status of ['new', 'proposed', 'approved', 'archived']) assert.ok(TopicSchema.safeParse(T({ status })).success, status);
  assert.equal(TopicSchema.safeParse(T({ status: 'active' })).success, false);
});

function raw(base, method, p, body) {
  const u = new URL(base);
  return new Promise((resolve, reject) => {
    const req = http.request({ host: u.hostname, port: u.port, method, path: p, headers: { 'content-type': 'application/json' } }, (res) => {
      const c = []; res.on('data', (x) => c.push(x));
      res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(Buffer.concat(c).toString('utf8') || 'null') }));
    });
    req.on('error', reject); req.end(JSON.stringify(body ?? {}));
  });
}

test('API: người thật duyệt được; tên máy / type khác human bị từ chối; không có chủ đề -> 404; CSRF Origin lạ -> 403', async () => {
  const repos = await createRepos(tmp('tm-topic-api-'));
  await repos.topics.upsert(T());
  const srv = await startServer({ repos, config: loadConfig({}, '/nonexistent.json'), knowledgeDir: tmp('tm-topic-kb-'), port: 0 });
  try {
    const url = '/api/topics/topic_fx/approve';
    assert.equal((await raw(srv.url, 'POST', url, { actor: { type: 'human', name: 'Claude' } })).status, 400);
    assert.equal((await raw(srv.url, 'POST', url, { actor: { type: 'llm', name: 'Lan' } })).status, 403);
    assert.equal((await raw(srv.url, 'POST', url, { actor: { type: 'human', name: '  ' } })).status, 400);
    assert.equal((await raw(srv.url, 'POST', '/api/topics/none/approve', { actor: { type: 'human', name: 'Lan' } })).status, 404);
    assert.equal(repos.topics.get('topic_fx').status, 'proposed');
    const ok = await raw(srv.url, 'POST', url, { actor: { type: 'human', name: 'Lan' } });
    assert.equal(ok.status, 200); assert.equal(ok.json.status, 'approved'); assert.equal(ok.json.approvedBy, 'Lan');
    assert.equal(repos.topics.get('topic_fx').approvedByType, 'human');
    const u = new URL(srv.url);
    const bad = await new Promise((resolve) => { const r = http.request({ host: u.hostname, port: u.port, method: 'POST', path: url, headers: { 'content-type': 'application/json', origin: 'http://evil.example' } }, (res) => { res.resume(); resolve(res.statusCode); }); r.end('{}'); });
    assert.equal(bad, 403);
  } finally { await srv.close(); }
});

test('CLI: topic list / approve (cần --by; tên máy bị từ chối)', async () => {
  const dir = tmp('tm-topic-cli-'); const repos = await createRepos(dir); await repos.topics.upsert(T());
  fs.writeFileSync(path.join(dir, 'none.json'), '{}');
  const cli = (...a) => spawnSync(process.execPath, [path.join(HERE, '..', 'cli.mjs'), 'topic', ...a], { env: { ...process.env, TRENDMIND_DATA_DIR: dir, TRENDMIND_KNOWLEDGE_DIR: path.join(dir, 'kb'), TRENDMIND_CONFIG_PATH: path.join(dir, 'none.json') }, encoding: 'utf8' });
  assert.match(cli('list').stdout, /topic_fx\s+proposed/);
  assert.notEqual(cli('approve', 'topic_fx').status, 0);
  const bot = cli('approve', 'topic_fx', '--by', 'bot'); assert.equal(bot.status, 1); assert.match(bot.stderr, /invalid_actor/);
  const ok = cli('approve', 'topic_fx', '--by', 'Lan'); assert.equal(ok.status, 0, ok.stderr);
  assert.match(cli('list').stdout, /topic_fx\s+approved.*duyệt: Lan/);
});

test('research-weekly chỉ nhặt chủ đề sau khi người duyệt', async () => {
  const dir = tmp('tm-topic-job-'); const repos = await createRepos(dir);
  await repos.topics.upsert(T()); await repos.documents.add(DOC);
  const config = loadConfig({}, '/nonexistent.json');
  const run = () => runJob('research-weekly', { repos, config, http: {}, llm: createOfflineProvider(), now: new Date('2026-12-13T00:00:00Z'), knowledgeDir: path.join(dir, 'kb') });
  assert.equal((await run()).stats.processed, 0);
  await approveTopic(repos, 'topic_fx', { type: 'human', name: 'Lan' });
  assert.equal((await run()).stats.processed, 1);
});
