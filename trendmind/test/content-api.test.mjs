// Test API Content Studio / Script Editor / cổng duyệt (provider offline, dữ liệu FIXTURE trong thư mục tạm).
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

const JSON_H = { 'content-type': 'application/json' };
let srv; let repos; let base;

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
const send = (method, p, b, headers = JSON_H) => raw({ method, path: p, headers, body: typeof b === 'string' ? b : JSON.stringify(b ?? {}) });
const post = (p, b, h) => send('POST', p, b, h);
const get = (p) => raw({ path: p });

before(async () => {
  repos = await createRepos(fs.mkdtempSync(path.join(os.tmpdir(), 'trendmind-capi-')));
  await loadSeed(repos); // topic_demo_*, claim demo
  await repos.topics.upsert({ id: 'topic_empty', category: 'ai-agents', slug: 'empty', title: 'Fixture không claim', status: 'approved' });
  const config = loadConfig({}, '/nonexistent.json');
  srv = await startServer({ repos, config, knowledgeDir: fs.mkdtempSync(path.join(os.tmpdir(), 'trendmind-capi-kb-')), port: 0 });
  base = srv.url;
});
after(async () => { await srv.close(); });

let ideaId; let scriptId;

test('POST /api/ideas: validate body, 404 topic lạ, 409 chủ đề không có claim, 415 CSRF', async () => {
  assert.equal((await post('/api/ideas', {}, { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await post('/api/ideas', {})).status, 400);
  assert.equal((await post('/api/ideas', { topicId: 'topic_demo_3', extra: 1 })).status, 400);
  assert.equal((await post('/api/ideas', '{bad')).status, 400);
  assert.equal((await post('/api/ideas', { topicId: 'nope' })).status, 404);
  const r = await post('/api/ideas', { topicId: 'topic_empty' });
  assert.equal(r.status, 409); assert.ok(r.json.error); assert.ok(!/at .*\.mjs/.test(r.text));
});

test('POST /api/ideas tạo 3-5 ý tưởng (demo kế thừa); GET /api/ideas?topicId lọc', async () => {
  const r = await post('/api/ideas', { topicId: 'topic_demo_3' });
  assert.equal(r.status, 201);
  assert.ok(r.json.ideas.length >= 3 && r.json.ideas.length <= 5);
  assert.ok(r.json.ideas.every((i) => i.status === 'new' && i.demo === true && i.series));
  ideaId = r.json.ideas[0].id;
  const l = await get('/api/ideas?topicId=topic_demo_3');
  assert.equal(l.status, 200); assert.ok(l.json.ideas.length >= 3);
  assert.equal((await get('/api/ideas?topicId=topic_empty')).json.ideas.length, 0);
});

test('POST /api/scripts: validate, 404, tạo draft demo; GET list + detail có issues/audit', async () => {
  assert.equal((await post('/api/scripts', {})).status, 400);
  assert.equal((await post('/api/scripts', { ideaId: 'nope' })).status, 404);
  const r = await post('/api/scripts', { ideaId });
  assert.equal(r.status, 201);
  assert.equal(r.json.script.status, 'draft'); assert.equal(r.json.script.demo, true);
  scriptId = r.json.script.id;
  const list = await get('/api/scripts');
  assert.ok(list.json.scripts.some((s) => s.id === scriptId && s.status === 'draft' && s.demo === true));
  const d = await get(`/api/scripts/${scriptId}`);
  assert.equal(d.status, 200);
  assert.ok(Array.isArray(d.json.issues) && Array.isArray(d.json.audit) && d.json.script.id === scriptId);
  assert.equal(d.json.issues.filter((i) => i.severity === 'error').length, 0);
  assert.ok(d.json.claims.length >= 1);
  assert.equal((await get('/api/scripts/nope')).status, 404);
});

test('approve khi chưa pending -> 409; approve không có approver / rỗng / trường lạ -> 400', async () => {
  assert.equal((await post(`/api/scripts/${scriptId}/approve`, { approver: 'Lan' })).status, 409);
  const sub = await post(`/api/scripts/${scriptId}/submit`, {});
  assert.equal(sub.status, 200); assert.equal(sub.json.script.status, 'pending_approval');
  for (const b of [{}, { approver: '' }, { approver: '   ' }, { approver: 5 }, { approver: 'Lan', actor: { type: 'system' } }]) {
    assert.equal((await post(`/api/scripts/${scriptId}/approve`, b)).status, 400, JSON.stringify(b));
  }
  assert.equal(repos.scripts.get(scriptId).status, 'pending_approval');
  assert.equal((await post(`/api/scripts/${scriptId}/approve`, { approver: 'Lan' }, { 'content-type': 'text/plain' })).status, 415);
});

test('reject cần lý do (400), rồi về draft; sau đó submit + approve với tên người -> approved, audit đủ', async () => {
  assert.equal((await post(`/api/scripts/${scriptId}/reject`, {})).status, 400);
  assert.equal((await post(`/api/scripts/${scriptId}/reject`, { reason: ' ' })).status, 400);
  const rj = await post(`/api/scripts/${scriptId}/reject`, { reason: 'Hook chưa rõ', by: 'Lan' });
  assert.equal(rj.status, 200); assert.equal(rj.json.script.status, 'draft');
  assert.equal((await post(`/api/scripts/${scriptId}/submit`, {})).status, 200);
  const ap = await post(`/api/scripts/${scriptId}/approve`, { approver: 'Lan' });
  assert.equal(ap.status, 200); assert.equal(ap.json.script.status, 'approved'); assert.equal(ap.json.script.approvedBy, 'Lan');
  const d = await get(`/api/scripts/${scriptId}`);
  assert.deepEqual(d.json.audit.map((a) => `${a.from}>${a.to}`), ['draft>pending_approval', 'pending_approval>draft', 'draft>pending_approval', 'pending_approval>approved']);
  assert.deepEqual(d.json.audit.at(-1).actor, { type: 'human', name: 'Lan' });
});

test('PATCH: strict body (status/approvedBy -> 400); approved -> tạo bản sửa draft mới có parentId', async () => {
  for (const b of [{ status: 'approved' }, { approvedBy: 'x' }, { unknown: 1 }, { cta: 5 }]) assert.equal((await send('PATCH', `/api/scripts/${scriptId}`, b)).status, 400, JSON.stringify(b));
  const r = await send('PATCH', `/api/scripts/${scriptId}`, { cta: 'Bản sửa', editor: 'Minh' });
  assert.equal(r.status, 200); assert.equal(r.json.revision, true);
  assert.notEqual(r.json.script.id, scriptId); assert.equal(r.json.script.parentId, scriptId); assert.equal(r.json.script.status, 'draft');
  assert.equal(repos.scripts.get(scriptId).status, 'approved');
  assert.equal((await send('PATCH', '/api/scripts/nope', { cta: 'x' })).status, 404);
  assert.equal((await send('PATCH', `/api/scripts/${scriptId}`, { cta: 'x' }, { 'content-type': 'text/plain' })).status, 415);
});

test('gate refusal: nội dung giật gân/số lạ -> submit trả 422 {error, issues}; draft sửa được; pending không sửa được (409)', async () => {
  const r0 = await post('/api/scripts', { ideaId });
  const id = r0.json.script.id;
  const ed = await send('PATCH', `/api/scripts/${id}`, { caption: 'Thật sốc! Tăng 77% chỉ trong một đêm.' });
  assert.equal(ed.status, 200); assert.equal(ed.json.revision, false); assert.equal(ed.json.script.id, id);
  assert.ok(ed.json.issues.some((i) => i.code === 'sensational') && ed.json.issues.some((i) => i.code === 'unsupported_number'));
  const sub = await post(`/api/scripts/${id}/submit`, {});
  assert.equal(sub.status, 422);
  assert.ok(sub.json.error && sub.json.issues.some((i) => i.code === 'sensational'));
  assert.equal(repos.scripts.get(id).status, 'draft');
  await send('PATCH', `/api/scripts/${id}`, { caption: 'Bản tóm tắt trung tính.' });
  assert.equal((await post(`/api/scripts/${id}/submit`, {})).status, 200);
  assert.equal((await send('PATCH', `/api/scripts/${id}`, { cta: 'x' })).status, 409);
  assert.equal((await post(`/api/scripts/${id}/submit`, {})).status, 409);
});

test('R1: PATCH {title, status} -> 400 (strict, không bỏ status âm thầm); audit lỗi -> 500 nói rõ stateChanged', async () => {
  const r0 = await post('/api/scripts', { ideaId });
  const id = r0.json.script.id;
  assert.equal((await send('PATCH', `/api/scripts/${id}`, { title: 'x', status: 'approved' })).status, 400);
  assert.equal(repos.scripts.get(id).status, 'draft'); assert.notEqual(repos.scripts.get(id).title, 'x');
  const good = repos.scriptAudit;
  repos.scriptAudit = { ...good, append: async () => { throw new Error('disk full'); } };
  try {
    const r = await post(`/api/scripts/${id}/submit`, {});
    assert.equal(r.status, 500); assert.equal(r.json.code, 'audit_failed'); assert.equal(r.json.stateChanged, false); assert.ok(!/at .*\.mjs/.test(r.text));
  } finally { repos.scriptAudit = good; }
  assert.equal(repos.scripts.get(id).status, 'draft');
});
