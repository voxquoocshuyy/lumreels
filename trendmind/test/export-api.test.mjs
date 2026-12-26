// Test API export sang LumReels: lumreels giả được tiêm vào server; dữ liệu FIXTURE trong thư mục tạm.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createRepos } from '../src/storage/repos.mjs';
import { loadConfig, DEFAULTS } from '../src/config/index.mjs';
import { startServer } from '../src/server/server.mjs';
import { transition } from '../src/content/approval.mjs';

const NOW = '2026-12-12T00:00:00.000Z';
const LAN = { type: 'human', name: 'Lan' };
const JSON_H = { 'content-type': 'application/json' };
let srv; let repos; let base; let calls; let failTemplates = false;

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
const goodScript = (id, over = {}) => ({
  id, topicId: 'topic_x', status: 'draft', schemaVersion: 1, hook3s: 'AI agent đang thay đổi cách làm việc',
  script30: 'AI agent đang thay đổi cách làm việc. Nhà cung cấp công bố tỷ lệ chấp nhận tăng 40% trong quý. Theo dõi để xem tiếp.',
  script45: 'AI agent đang thay đổi cách làm việc. Nhà cung cấp công bố tỷ lệ chấp nhận tăng 40% trong quý. Theo dõi để xem tiếp.',
  script60: 'AI agent đang thay đổi cách làm việc. Nhà cung cấp công bố tỷ lệ chấp nhận tăng 40% trong quý. Theo dõi để xem tiếp.',
  voiceover: 'AI agent đang thay đổi cách làm việc.', caption: 'AI agent tăng 40%.', cta: 'Theo dõi để xem tiếp.', hashtags: ['#AIagent'], visuals: ['Chữ lớn'],
  platformVariants: { youtubeShorts: { caption: 'a' }, facebookReels: { caption: 'a' }, instagramReels: { caption: 'a' } }, citations: ['clm_a'], ...over,
});
async function approved(id, over) {
  await repos.scripts.upsert(goodScript(id, over));
  for (const to of ['pending_approval', 'approved']) await transition(repos, id, to, LAN, { bannedWords: DEFAULTS.bannedWords, now: () => NOW });
}

before(async () => {
  repos = await createRepos(fs.mkdtempSync(path.join(os.tmpdir(), 'trendmind-xapi-')));
  await repos.topics.upsert({ id: 'topic_x', category: 'ai-agents', slug: 'x', title: 'Fixture', status: 'approved' });
  await repos.documents.add({ id: 'doc_x', sourceId: 's', url: 'https://example.com/a', title: 'Fixture doc', publishedAt: NOW, updatedAt: null, retrievedAt: NOW, topicIds: ['topic_x'] });
  await repos.claims.add({ id: 'clm_a', topicId: 'topic_x', text: 'Nhà cung cấp công bố tỷ lệ chấp nhận tăng 40% trong quý.', kind: 'company_announcement', confidence: 'medium', createdAt: NOW, evidence: [{ documentId: 'doc_x', quote: 'adoption rose 40% in the quarter' }] });
  calls = [];
  const lumreels = async () => {
    if (failTemplates) throw new Error('boom nội bộ /secret/path');
    return { createJob: (i) => { calls.push(i); return { id: `job_api_${calls.length}` }; }, listTemplates: () => [{ id: '001', name: 'A' }, { id: '002', name: 'B' }], jobsDir: '/fake/jobs', readJob: (id) => (/^job_api_\d+$/.test(id) ? { id, source: 'trendmind', templateId: id === 'job_api_77' ? '002' : '001', durationS: id === 'job_api_77' ? 45 : 30 } : null) };
  };
  srv = await startServer({ repos, config: loadConfig({}, '/nonexistent.json'), knowledgeDir: fs.mkdtempSync(path.join(os.tmpdir(), 'trendmind-xapi-kb-')), port: 0, lumreels });
  base = srv.url;
});
after(async () => { await srv.close(); });

test('GET /api/lumreels/templates: danh sách; lỗi nạp -> 200 rỗng + error, không stack', async () => {
  const r = await raw({ path: '/api/lumreels/templates' });
  assert.equal(r.status, 200); assert.deepEqual(r.json.templates.map((t) => t.id), ['001', '002']);
  failTemplates = true;
  const f = await raw({ path: '/api/lumreels/templates' });
  failTemplates = false;
  assert.equal(f.status, 200); assert.deepEqual(f.json.templates, []); assert.ok(f.json.error); assert.ok(!/at .*\.mjs/.test(f.text));
});

test('export: 415 CSRF, body strict 400, 404, 409 chưa duyệt, createJob không gọi', async () => {
  await repos.scripts.upsert(goodScript('d1'));
  const ok = { templateId: '001', durationS: 30, approver: 'Lan' };
  assert.equal((await post('/api/scripts/d1/export', ok, { 'content-type': 'text/plain' })).status, 415);
  for (const b of [{}, { ...ok, approver: '' }, { ...ok, extra: 1 }, { ...ok, durationS: '30' }, { ...ok, allowDemo: 'yes' }, { templateId: '001', durationS: 30 }, { ...ok, actor: { type: 'system' } }]) {
    assert.equal((await post('/api/scripts/d1/export', b)).status, 400, JSON.stringify(b));
  }
  assert.equal((await post('/api/scripts/d1/export', '{bad')).status, 400);
  assert.equal((await post('/api/scripts/nope/export', ok)).status, 404);
  const r = await post('/api/scripts/d1/export', ok);
  assert.equal(r.status, 409); assert.equal(r.json.code, 'NotApproved');
  assert.equal(calls.length, 0);
});

test('export approved: 422 duration/template lạ, 200 {jobId}, lần hai 409 AlreadyExported', async () => {
  await approved('a1');
  assert.equal((await post('/api/scripts/a1/export', { templateId: '001', durationS: 20, approver: 'Lan' })).status, 422);
  assert.equal((await post('/api/scripts/a1/export', { templateId: '999', durationS: 30, approver: 'Lan' })).json.code, 'InvalidTemplate');
  assert.equal((await post('/api/scripts/a1/export', { templateId: '001', durationS: 30, approver: 'Claude' })).status, 400);
  assert.equal(calls.length, 0);
  const r = await post('/api/scripts/a1/export', { templateId: '002', durationS: 45, approver: 'Lan' });
  assert.equal(r.status, 200); assert.equal(r.json.jobId, 'job_api_1'); assert.equal(r.json.caption, 'AI agent tăng 40%.'); assert.deepEqual(r.json.hashtags, ['#AIagent']); assert.ok(r.json.platformVariants.youtubeShorts);
  assert.equal(calls[0].templateId, '002'); assert.equal(calls[0].durationS, 45);
  assert.equal(repos.scripts.get('a1').status, 'exported'); assert.equal(repos.scripts.get('a1').jobId, 'job_api_1');
  const again = await post('/api/scripts/a1/export', { templateId: '002', durationS: 45, approver: 'Lan' });
  assert.equal(again.status, 409); assert.equal(again.json.code, 'AlreadyExported'); assert.equal(calls.length, 1);
});

test('export: ScriptNotClean 422 kèm issues; demo 422 DemoBlocked, allowDemo:true -> 200', async () => {
  await approved('n1');
  await repos.scripts.update('n1', (c) => ({ ...c, script30: `${c.script30} Tăng 99% mỗi tháng.` }));
  const r = await post('/api/scripts/n1/export', { templateId: '001', durationS: 30, approver: 'Lan' });
  assert.equal(r.status, 422); assert.equal(r.json.code, 'ScriptNotClean'); assert.ok(r.json.issues.length);
  await approved('m1', { demo: true });
  const before = calls.length;
  const d = await post('/api/scripts/m1/export', { templateId: '001', durationS: 30, approver: 'Lan' });
  assert.equal(d.status, 422); assert.equal(d.json.code, 'DemoBlocked'); assert.equal(calls.length, before);
  const ok = await post('/api/scripts/m1/export', { templateId: '001', durationS: 30, approver: 'Lan', allowDemo: true });
  assert.equal(ok.status, 200); assert.equal(calls.length, before + 1);
});

const rsv = (scriptId, extra = {}) => ({ reservationId: `r_${scriptId}`, scriptId, at: NOW, actor: LAN, templateId: '001', durationS: 30, demo: false, allowDemo: false, ...extra });
const writeRows = (rows) => fs.appendFileSync(path.join(repos.dataDir, 'exports.jsonl'), rows.map((r) => `${JSON.stringify(r)}\n`).join(''));
const E = (id, b) => post(`/api/scripts/${id}/export`, b);

test('orphan: export -> 409 ExportInProgressOrOrphaned kèm reservation + reservedAt + jobs dir; release strict/422/409; release xong export lại được', async () => {
  await approved('o1');
  writeRows([{ ...rsv('o1'), event: 'reserved' }]);
  const ok = { templateId: '001', durationS: 30, approver: 'Lan' };
  const before = calls.length;
  const r = await E('o1', ok);
  assert.equal(r.status, 409); assert.equal(r.json.code, 'ExportInProgressOrOrphaned'); assert.equal(r.json.reservation.reservationId, 'r_o1');
  assert.ok(r.json.error.includes(NOW) && r.json.error.includes('/fake/jobs'));
  const url = '/api/scripts/o1/export/release';
  assert.equal((await post(url, { approver: 'Lan' }, { 'content-type': 'text/plain' })).status, 415);
  for (const b of [{}, { approver: 'Lan' }, { reason: 'x' }, { approver: 'Lan', reason: ' ' }, { approver: 'Lan', reason: 'x', extra: 1 }, { approver: 'Claude', reason: 'x' }]) assert.equal((await post(url, b)).status, 400, JSON.stringify(b));
  assert.equal((await post('/api/scripts/nope/export/release', { approver: 'Lan', reason: 'x' })).status, 404);
  const rel = await post(url, { approver: 'Lan', reason: 'đã kiểm tra jobs/, không có job' });
  assert.equal(rel.status, 200); assert.equal(rel.json.released, true);
  assert.equal((await post(url, { approver: 'Lan', reason: 'x' })).json.code, 'NoReservation');
  const again = await E('o1', ok);
  assert.equal(again.status, 200); assert.equal(calls.length, before + 1);
});

test('orphan có jobId: release 409 ReleaseRefused; link-job strict, 422 job lạ, 200 hoàn tất kèm audit linkedJob', async () => {
  await approved('o2');
  writeRows([{ ...rsv('o2', { templateId: '002', durationS: 45 }), event: 'reserved' }, { reservationId: 'r_o2', scriptId: 'o2', event: 'job_created', jobId: 'job_api_77', at: NOW }]);
  const rel = await post('/api/scripts/o2/export/release', { approver: 'Lan', reason: 'thử' });
  assert.equal(rel.status, 409); assert.equal(rel.json.code, 'ReleaseRefused'); assert.ok(rel.json.error.includes('job_api_77'));
  const url = '/api/scripts/o2/export/link-job';
  for (const b of [{}, { approver: 'Lan' }, { jobId: 'job_api_77' }, { approver: 'Lan', jobId: 'job_api_77', x: 1 }, { approver: 'system', jobId: 'job_api_77' }, { approver: 'Lan', jobId: 'job_api_77', force: 'yes' }]) assert.equal((await post(url, b)).status, 400, JSON.stringify(b));
  assert.equal((await post(url, { approver: 'Lan', jobId: 'job_other' })).status, 422);
  assert.equal((await post(url, { approver: 'Lan', jobId: 'job_api_78' })).status, 409); // LinkMismatch
  const ok = await post(url, { approver: 'Minh', jobId: 'job_api_77' });
  assert.equal(ok.status, 200); assert.equal(ok.json.jobId, 'job_api_77');
  assert.equal(repos.scripts.get('o2').status, 'exported');
  const a = repos.scriptAudit.byScript('o2').at(-1); assert.equal(a.linkedJob, true); assert.equal(a.durationS, 45);
});

test('guard tuổi qua API: reservation trẻ -> 409 ExportStillInFlight; force boolean strict, cần reason', async () => {
  await approved('y1');
  writeRows([{ ...rsv('y1', { at: new Date().toISOString() }), event: 'reserved' }]);
  const r = await post('/api/scripts/y1/export/release', { approver: 'Lan', reason: 'thử' });
  assert.equal(r.status, 409); assert.equal(r.json.code, 'ExportStillInFlight');
  assert.equal((await post('/api/scripts/y1/export/release', { approver: 'Lan', reason: 'thử', force: 1 })).status, 400);
  const f = await post('/api/scripts/y1/export/release', { approver: 'Lan', reason: 'đã kiểm tra, crash', force: true });
  assert.equal(f.status, 200);
});
