// Test export sang LumReels: createJob luôn là bản giả được tiêm (không chạm LumReels thật). Dữ liệu FIXTURE trong thư mục tạm.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRepos } from '../src/storage/repos.mjs';
import { DEFAULTS } from '../src/config/index.mjs';
import { transition } from '../src/content/approval.mjs';
import { exportToLumreels, releaseExportReservation, linkExportedJob, MIN_ORPHAN_AGE_MS, ExportError } from '../src/content/export-lumreels.mjs';

const NOW = '2026-12-12T00:00:00.000Z';
const LAN = { type: 'human', name: 'Lan' };
const opts = { bannedWords: DEFAULTS.bannedWords, now: () => NOW };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'trendmind-export-'));

async function world() {
  const repos = await createRepos(tmp());
  await repos.topics.upsert({ id: 'topic_x', category: 'ai-agents', slug: 'x', title: 'Fixture chủ đề', status: 'approved' });
  await repos.documents.add({ id: 'doc_x', sourceId: 'src_x', url: 'https://example.com/a', title: 'Fixture doc', publishedAt: NOW, updatedAt: null, retrievedAt: NOW, topicIds: ['topic_x'] });
  await repos.claims.add({ id: 'clm_a', topicId: 'topic_x', text: 'Nhà cung cấp công bố tỷ lệ chấp nhận tăng 40% trong quý.', kind: 'company_announcement', confidence: 'medium', createdAt: NOW, evidence: [{ documentId: 'doc_x', quote: 'adoption rose 40% in the quarter' }] });
  return repos;
}
const goodScript = (over = {}) => ({
  id: 'scr_1', topicId: 'topic_x', status: 'draft', schemaVersion: 1,
  hook3s: 'AI agent đang thay đổi cách làm việc',
  script30: 'KB30 AI agent đang thay đổi cách làm việc. Nhà cung cấp công bố tỷ lệ chấp nhận tăng 40% trong quý. Theo dõi để xem tiếp.',
  script45: 'KB45 AI agent đang thay đổi cách làm việc. Nhà cung cấp công bố tỷ lệ chấp nhận tăng 40% trong quý. Theo dõi để xem tiếp.',
  script60: 'KB60 AI agent đang thay đổi cách làm việc. Nhà cung cấp công bố tỷ lệ chấp nhận tăng 40% trong quý. Theo dõi để xem tiếp.',
  voiceover: 'AI agent đang thay đổi cách làm việc.', caption: 'AI agent và tỷ lệ chấp nhận tăng 40%.', cta: 'Theo dõi để xem tiếp.',
  hashtags: ['#AIagent'], visuals: ['Chữ lớn'],
  platformVariants: { youtubeShorts: { caption: 'a' }, facebookReels: { caption: 'a' }, instagramReels: { caption: 'a' } },
  citations: ['clm_a'], ...over,
});
async function scriptAt(repos, id, status, over = {}) {
  await repos.scripts.upsert(goodScript({ id, ...over }));
  const steps = { draft: [], pending_approval: ['pending_approval'], approved: ['pending_approval', 'approved'] }[status];
  for (const to of steps) await transition(repos, id, to, LAN, opts);
}
function fake({ fail, delay = 0 } = {}) {
  const calls = [];
  return {
    calls,
    createJob: async (input) => { calls.push(input); if (delay) await new Promise((r) => setTimeout(r, delay)); if (fail) throw new Error(fail); return { id: `job_fake_${calls.length}` }; },
    listTemplates: () => [{ id: '001' }, { id: '002' }],
    jobsDir: '/fake/jobs', readJob: (id) => { const m = /^job_fake_(\d+)$/.exec(id); const i = m && calls[Number(m[1]) - 1]; return i ? { id, source: i.source, templateId: i.templateId, durationS: i.durationS } : null; },
  };
}
const run = (repos, lumreels, id, over = {}) => exportToLumreels(id, { repos, lumreels, templateId: '001', durationS: 30, actor: LAN, ...opts, ...over });
const rejects = (p, code) => assert.rejects(p, (e) => e instanceof ExportError && e.code === code, code);

test('draft / pending_approval -> NotApproved, createJob không được gọi', async () => {
  const repos = await world(); const lr = fake();
  await scriptAt(repos, 'a', 'draft'); await scriptAt(repos, 'b', 'pending_approval');
  await rejects(run(repos, lr, 'a'), 'NotApproved');
  await rejects(run(repos, lr, 'b'), 'NotApproved');
  await rejects(run(repos, lr, 'nope'), 'ScriptNotFound');
  assert.equal(lr.calls.length, 0);
});

test('approved: createJob đúng một lần, content = scriptNN của độ dài chọn (30/45/60), manual, jobId lưu + status exported', async () => {
  for (const d of [30, 45, 60]) {
    const repos = await world(); const lr = fake();
    await scriptAt(repos, 'a', 'approved');
    const r = await run(repos, lr, 'a', { durationS: d, templateId: '002' });
    assert.equal(r.jobId, 'job_fake_1');
    assert.equal(lr.calls.length, 1);
    const c = lr.calls[0];
    assert.equal(c.templateId, '002'); assert.equal(c.durationS, d); assert.equal(c.mode, 'manual');
    assert.equal(c.content, repos.scripts.get('a')[`script${d}`].trim());
    assert.ok(c.content.startsWith(`KB${d} `));
    assert.deepEqual(Object.keys(c).sort(), ['content', 'durationS', 'mode', 'source', 'templateId']);
    const s = repos.scripts.get('a');
    assert.equal(s.status, 'exported'); assert.equal(s.jobId, 'job_fake_1'); assert.equal(s.exportedBy, 'Lan');
  }
});

test('audit: một dòng approved->exported, actor human, reason chứa jobId/templateId/durationS, trường jobId', async () => {
  const repos = await world(); const lr = fake();
  await scriptAt(repos, 'a', 'approved');
  await run(repos, lr, 'a', { durationS: 45, templateId: '002' });
  const a = repos.scriptAudit.byScript('a').at(-1);
  assert.equal(a.from, 'approved'); assert.equal(a.to, 'exported');
  assert.deepEqual(a.actor, LAN);
  assert.equal(a.jobId, 'job_fake_1'); assert.equal(a.templateId, '002'); assert.equal(a.durationS, 45);
  assert.match(a.reason, /job_fake_1/); assert.match(a.reason, /002/); assert.match(a.reason, /45/);
});

test('gọi lần hai trên script exported -> AlreadyExported, createJob không gọi lại', async () => {
  const repos = await world(); const lr = fake();
  await scriptAt(repos, 'a', 'approved');
  await run(repos, lr, 'a');
  await rejects(run(repos, lr, 'a'), 'AlreadyExported');
  assert.equal(lr.calls.length, 1);
});

test('script approved nhưng đã có jobId -> AlreadyExported', async () => {
  const repos = await world(); const lr = fake();
  await scriptAt(repos, 'a', 'approved');
  await repos.scripts.update('a', (c) => ({ ...c, jobId: 'job_old' }));
  await rejects(run(repos, lr, 'a'), 'AlreadyExported');
  assert.equal(lr.calls.length, 0);
});

test('InvalidDuration / template lạ / content rỗng: createJob không gọi, trạng thái giữ nguyên', async () => {
  const repos = await world(); const lr = fake();
  await scriptAt(repos, 'a', 'approved');
  for (const d of [0, 20, 31, '30', 90, null, undefined, NaN]) await rejects(run(repos, lr, 'a', { durationS: d }), 'InvalidDuration');
  for (const t of ['999', '', '  ', null, 1, undefined]) await rejects(run(repos, lr, 'a', { templateId: t }), 'InvalidTemplate');
  await repos.scripts.update('a', (c) => ({ ...c, script45: '   ' }));
  await rejects(run(repos, lr, 'a', { durationS: 45 }), 'ScriptNotClean'); // trường trống bị checkScript (missing_field) chặn trước
  await repos.scripts.update('a', (c) => ({ ...c, script45: goodScript().script45, script60: 'Nhà cung cấp công bố tỷ lệ chấp nhận tăng 40% trong quý. '.repeat(80) }));
  await rejects(run(repos, lr, 'a', { durationS: 60 }), 'InvalidContent');
  assert.equal(lr.calls.length, 0); assert.equal(repos.scripts.get('a').status, 'approved');
});

test('ScriptNotClean: nội dung đổi sau duyệt thành có lỗi -> chặn, kèm issues', async () => {
  const repos = await world(); const lr = fake();
  await scriptAt(repos, 'a', 'approved');
  await repos.scripts.update('a', (c) => ({ ...c, script30: `${c.script30} Tăng 99% mỗi tháng.` }));
  await assert.rejects(run(repos, lr, 'a'), (e) => e.code === 'ScriptNotClean' && e.issues.some((i) => i.severity === 'error'));
  assert.equal(lr.calls.length, 0); assert.equal(repos.scripts.get('a').status, 'approved');
});

test('DemoBlocked mặc định (demo:true hoặc [DEMO]); allowDemo:true cho qua', async () => {
  const repos = await world(); const lr = fake();
  await scriptAt(repos, 'd1', 'approved', { demo: true });
  await scriptAt(repos, 'd2', 'approved', { cta: '[DEMO] Theo dõi để xem tiếp.' });
  await rejects(run(repos, lr, 'd1'), 'DemoBlocked');
  await rejects(run(repos, lr, 'd2'), 'DemoBlocked');
  assert.equal(lr.calls.length, 0);
  await run(repos, lr, 'd1', { allowDemo: true });
  assert.equal(lr.calls.length, 1); assert.equal(repos.scripts.get('d1').status, 'exported');
  await rejects(run(repos, lr, 'd2', { allowDemo: 'yes' }), 'DemoBlocked'); // chỉ boolean true
});

test('actor: system/llm/tên máy/rỗng bị từ chối, createJob không gọi', async () => {
  const repos = await world(); const lr = fake();
  await scriptAt(repos, 'a', 'approved');
  for (const actor of [{ type: 'system', name: 'x' }, { type: 'llm', name: 'x' }, { type: 'human', name: 'Claude' }, { type: 'human', name: ' ' }, { type: 'human' }, null]) {
    await rejects(run(repos, lr, 'a', { actor }), 'InvalidActor');
  }
  assert.equal(lr.calls.length, 0); assert.equal(repos.scripts.get('a').status, 'approved');
});

test('đồng thời: hai export song song -> đúng một createJob, bên kia bị từ chối có kiểu', async () => {
  const repos = await world(); const lr = fake({ delay: 30 });
  await scriptAt(repos, 'a', 'approved');
  const res = await Promise.allSettled([run(repos, lr, 'a'), run(repos, lr, 'a'), run(repos, lr, 'a', { actor: { type: 'human', name: 'Minh' } })]);
  assert.equal(lr.calls.length, 1);
  assert.equal(res.filter((r) => r.status === 'fulfilled').length, 1);
  for (const r of res.filter((x) => x.status === 'rejected')) assert.ok(['ExportInProgressOrOrphaned', 'AlreadyExported'].includes(r.reason.code), r.reason.code);
  assert.equal(repos.scripts.get('a').status, 'exported');
});

test('createJob throw -> ExportFailed, status vẫn approved, reservation nhả, thử lại được', async () => {
  const repos = await world(); const bad = fake({ fail: 'đĩa đầy' }); const good = fake();
  await scriptAt(repos, 'a', 'approved');
  await assert.rejects(run(repos, bad, 'a'), (e) => e.code === 'ExportFailed' && /đĩa đầy/.test(e.message));
  assert.equal(repos.scripts.get('a').status, 'approved'); assert.equal(repos.scripts.get('a').jobId, undefined);
  assert.equal(repos.scriptAudit.byScript('a').at(-1).to, 'approved');
  assert.equal((await run(repos, good, 'a')).jobId, 'job_fake_1');
  assert.equal(repos.scripts.get('a').status, 'exported');
});

test('transition lỗi sau createJob: ExportIncomplete, reservation giữ, lần sau -> ExportInProgressOrOrphaned (không job thứ hai)', async () => {
  const repos = await world(); const lr = fake();
  await scriptAt(repos, 'a', 'approved');
  const broken = { ...repos, scriptAudit: { ...repos.scriptAudit, append: async () => { throw new Error('audit hỏng'); } } };
  await assert.rejects(run(broken, lr, 'a'), (e) => e.code === 'ExportIncomplete' && e.jobId === 'job_fake_1');
  assert.equal(repos.scripts.get('a').status, 'approved'); // transition đã hoàn tác
  assert.equal(lr.calls.length, 1);
  await assert.rejects(run(repos, lr, 'a'), (e) => e.code === 'ExportInProgressOrOrphaned' && e.reservation.jobId === 'job_fake_1' && e.reservation.scriptId === 'a');
  assert.equal(lr.calls.length, 1);
});

test('reservation bị bỏ dở (crash giữa createJob và transition, chưa có jobId) vẫn phát hiện được', async () => {
  const repos = await world(); const lr = fake();
  await scriptAt(repos, 'a', 'approved');
  fs.writeFileSync(path.join(repos.dataDir, 'exports.jsonl'), `${JSON.stringify({ event: 'reserved', reservationId: 'r1', scriptId: 'a', at: NOW, actor: LAN, templateId: '001', durationS: 30 })}\n`);
  await assert.rejects(run(repos, lr, 'a'), (e) => e.code === 'ExportInProgressOrOrphaned' && e.reservation.reservationId === 'r1');
  assert.equal(lr.calls.length, 0);
});

// ---------- fix round 1 ----------
test('audit mang cờ demo/allowDemo (demo+allowDemo -> true/true; thường -> false/false) và dòng reserved cũng vậy', async () => {
  const repos = await world(); const lr = fake();
  await scriptAt(repos, 'd', 'approved', { demo: true }); await scriptAt(repos, 'n', 'approved');
  await run(repos, lr, 'd', { allowDemo: true }); await run(repos, lr, 'n');
  const ad = repos.scriptAudit.byScript('d').at(-1); const an = repos.scriptAudit.byScript('n').at(-1);
  assert.equal(ad.demo, true); assert.equal(ad.allowDemo, true);
  assert.equal(an.demo, false); assert.equal(an.allowDemo, false);
  const rows = fs.readFileSync(path.join(repos.dataDir, 'exports.jsonl'), 'utf8').trim().split('\n').map(JSON.parse).filter((r) => r.event === 'reserved');
  assert.deepEqual(rows.map((r) => [r.scriptId, r.demo, r.allowDemo]), [['d', true, true], ['n', false, false]]);
});

test('phát hiện demo chỉ bằng mã demo_content ([DEMO] trong văn bản, không có demo:true)', async () => {
  const repos = await world(); const lr = fake();
  await scriptAt(repos, 'd2', 'approved', { cta: '[DEMO] Theo dõi để xem tiếp.' });
  assert.equal(repos.scripts.get('d2').demo, undefined);
  await rejects(run(repos, lr, 'd2'), 'DemoBlocked');
  await run(repos, lr, 'd2', { allowDemo: true });
  assert.equal(repos.scriptAudit.byScript('d2').at(-1).demo, true);
});

test('kết quả trả caption/hashtags/cta/platformVariants/jobDir cho người đăng thủ công, KHÔNG gửi cho createJob', async () => {
  const repos = await world(); const lr = fake();
  await scriptAt(repos, 'a', 'approved');
  const r = await run(repos, lr, 'a');
  assert.equal(r.caption, 'AI agent và tỷ lệ chấp nhận tăng 40%.'); assert.deepEqual(r.hashtags, ['#AIagent']);
  assert.equal(r.cta, 'Theo dõi để xem tiếp.'); assert.ok(r.platformVariants.youtubeShorts);
  assert.equal(r.jobDir, path.join('/fake/jobs', 'job_fake_1'));
  assert.ok(!('caption' in lr.calls[0]) && !('hashtags' in lr.calls[0]));
});

test('ExportInProgressOrOrphaned: message nêu reservedAt và thư mục jobs để kiểm tra', async () => {
  const repos = await world(); const lr = fake();
  await scriptAt(repos, 'a', 'approved');
  const broken = { ...repos, scriptAudit: { ...repos.scriptAudit, append: async () => { throw new Error('x'); } } };
  await assert.rejects(run(broken, lr, 'a'), (e) => e.code === 'ExportIncomplete');
  await assert.rejects(run(repos, lr, 'a'), (e) => e.code === 'ExportInProgressOrOrphaned' && e.message.includes(NOW) && e.message.includes('/fake/jobs') && e.jobsDir === '/fake/jobs');
});

async function orphanNoJob(repos, id = 'a') {
  fs.writeFileSync(path.join(repos.dataDir, 'exports.jsonl'), `${JSON.stringify({ event: 'reserved', reservationId: 'r1', scriptId: id, at: NOW, actor: LAN, templateId: '001', durationS: 30, demo: false, allowDemo: false })}\n`);
}
const LATER = '2026-12-12T01:00:00.000Z'; // > 5 phút sau NOW
const rel = (repos, id, over = {}) => releaseExportReservation(id, { repos, actor: LAN, reason: 'đã kiểm tra jobs/, không có job', jobsDir: '/fake/jobs', now: () => LATER, ...over });
const jobOf = (over = {}) => (id) => (id === 'job_x1' ? { id, source: 'trendmind', templateId: '001', durationS: 30, ...over } : null);

test('release orphan không jobId: ghi dòng released có actor+reason; export lại thành công đúng một createJob mới', async () => {
  const repos = await world(); const lr = fake();
  await scriptAt(repos, 'a', 'approved'); await orphanNoJob(repos);
  await rel(repos, 'a');
  const row = fs.readFileSync(path.join(repos.dataDir, 'exports.jsonl'), 'utf8').trim().split('\n').map(JSON.parse).at(-1);
  assert.equal(row.event, 'released'); assert.equal(row.reservationId, 'r1'); assert.deepEqual(row.actor, LAN); assert.match(row.reason, /kiểm tra/);
  const r = await run(repos, lr, 'a');
  assert.equal(r.jobId, 'job_fake_1'); assert.equal(lr.calls.length, 1);
  assert.equal(repos.scripts.get('a').status, 'exported');
});

test('release: cần human có tên + lý do; không có reservation mở -> NoReservation; có jobId -> bị từ chối, message nêu job và link-job', async () => {
  const repos = await world(); const lr = fake();
  await scriptAt(repos, 'a', 'approved');
  await rejects(rel(repos, 'a'), 'NoReservation');
  await orphanNoJob(repos);
  for (const actor of [{ type: 'system', name: 'x' }, { type: 'llm', name: 'x' }, { type: 'human', name: 'Claude' }, { type: 'human', name: ' ' }, null]) await rejects(rel(repos, 'a', { actor }), 'InvalidActor');
  for (const reason of ['', '   ', undefined]) await rejects(rel(repos, 'a', { reason }), 'ReasonRequired');
  assert.ok(require_open(repos));
  // reservation có jobId (ExportIncomplete)
  const repos2 = await world();
  await scriptAt(repos2, 'a', 'approved');
  const broken = { ...repos2, scriptAudit: { ...repos2.scriptAudit, append: async () => { throw new Error('x'); } } };
  await assert.rejects(run(broken, lr, 'a'), (e) => e.code === 'ExportIncomplete');
  await assert.rejects(rel(repos2, 'a'), (e) => e.code === 'ReleaseRefused' && e.message.includes('job_fake_1') && /--link-job/.test(e.message) && e.jobId === 'job_fake_1');
});
const require_open = (repos) => fs.readFileSync(path.join(repos.dataDir, 'exports.jsonl'), 'utf8').includes('"reserved"') && !fs.readFileSync(path.join(repos.dataDir, 'exports.jsonl'), 'utf8').includes('"released"');

test('link-job: hoàn tất approved->exported với jobId có thật, audit có jobId + linkedJob, reservation đóng; không tạo job mới', async () => {
  const repos = await world(); const lr = fake();
  await scriptAt(repos, 'a', 'approved');
  const broken = { ...repos, scriptAudit: { ...repos.scriptAudit, append: async () => { throw new Error('x'); } } };
  await assert.rejects(run(broken, lr, 'a', { templateId: '002', durationS: 45 }), (e) => e.code === 'ExportIncomplete');
  const r = await linkExportedJob('a', { repos, actor: { type: 'human', name: 'Minh' }, jobId: 'job_fake_1', readJob: lr.readJob, now: () => LATER });
  assert.equal(r.jobId, 'job_fake_1');
  const s = repos.scripts.get('a'); assert.equal(s.status, 'exported'); assert.equal(s.jobId, 'job_fake_1'); assert.equal(s.exportedBy, 'Minh');
  const a = repos.scriptAudit.byScript('a').at(-1);
  assert.equal(a.to, 'exported'); assert.equal(a.jobId, 'job_fake_1'); assert.equal(a.linkedJob, true); assert.equal(a.templateId, '002'); assert.equal(a.durationS, 45);
  assert.equal(lr.calls.length, 1);
  await rejects(run(repos, lr, 'a'), 'AlreadyExported');
});

test('link-job: job không tồn tại / id sai dạng / actor không phải người / jobId khác reservation -> từ chối, status giữ approved', async () => {
  const repos = await world(); const lr = fake();
  await scriptAt(repos, 'a', 'approved'); await orphanNoJob(repos);
  const readJob = fake().readJob; const base = { repos, actor: LAN, readJob, now: () => LATER };
  await rejects(linkExportedJob('a', { ...base, jobId: 'job_fake_999x' }), 'UnknownJob');
  await rejects(linkExportedJob('a', { ...base, jobId: '../etc' }), 'UnknownJob');
  await rejects(linkExportedJob('a', { ...base, jobId: 'job_fake_1', actor: { type: 'system', name: 'x' } }), 'InvalidActor');
  await rejects(linkExportedJob('nope', { ...base, jobId: 'job_fake_1' }), 'ScriptNotFound');
  assert.equal(repos.scripts.get('a').status, 'approved');
  // reservation đã có jobId khác -> từ chối
  const repos2 = await world();
  await scriptAt(repos2, 'a', 'approved');
  const broken = { ...repos2, scriptAudit: { ...repos2.scriptAudit, append: async () => { throw new Error('x'); } } };
  await assert.rejects(run(broken, lr, 'a'), (e) => e.code === 'ExportIncomplete');
  await rejects(linkExportedJob('a', { repos: repos2, actor: LAN, jobId: 'job_fake_2', readJob: (id) => ({ id, source: 'trendmind', templateId: '001', durationS: 30 }), now: () => LATER }), 'LinkMismatch');
});

test('createJob lỗi VÀ ghi released lỗi: không che ExportFailed gốc, giữ reservation mở, nêu cả hai lỗi', async () => {
  const repos = await world(); const lr = fake({ fail: 'đĩa đầy' });
  await scriptAt(repos, 'a', 'approved');
  const file = path.join(repos.dataDir, 'exports.jsonl');
  const origAppend = fs.appendFileSync;
  // làm ghi 'released' thất bại: thay thư mục đích bằng file không ghi được sau khi 'reserved' đã ghi
  const lr2 = { ...lr, createJob: async (i) => { fs.rmSync(file); fs.mkdirSync(file); throw new Error('đĩa đầy'); } };
  await assert.rejects(run(repos, lr2, 'a'), (e) => e.code === 'ExportFailed' && /đĩa đầy/.test(e.message) && e.releaseError instanceof Error && /reservation/i.test(e.message));
  assert.equal(repos.scripts.get('a').status, 'approved');
  void origAppend;
});

// ---------- fix round 2 ----------
const link = (repos, over = {}) => linkExportedJob('a', { repos, actor: LAN, jobId: 'job_x1', readJob: jobOf(), now: () => LATER, ...over });

test('link-job kiểm job: không phải trendmind / sai template / sai duration / không có -> từ chối; job không có duration vẫn được; happy path', async () => {
  const repos = await world();
  await scriptAt(repos, 'a', 'approved'); await orphanNoJob(repos);
  await rejects(link(repos, { readJob: jobOf({ source: 'api' }) }), 'LinkMismatch');
  await rejects(link(repos, { readJob: jobOf({ templateId: '002' }) }), 'LinkMismatch');
  await rejects(link(repos, { readJob: jobOf({ durationS: 45 }) }), 'LinkMismatch');
  await rejects(link(repos, { readJob: () => null }), 'UnknownJob');
  await rejects(link(repos, { jobId: '../x' }), 'UnknownJob');
  assert.equal(repos.scripts.get('a').status, 'approved');
  const { durationS: _d, ...noDur } = { id: 'job_x1', source: 'trendmind', templateId: '001', durationS: 30 };
  assert.equal((await link(repos, { readJob: () => noDur })).jobId, 'job_x1');
  assert.equal(repos.scripts.get('a').jobId, 'job_x1');
});

test('link-job: job đã gắn cho script khác -> JobAlreadyLinked', async () => {
  const repos = await world();
  await scriptAt(repos, 'a', 'approved'); await orphanNoJob(repos);
  await scriptAt(repos, 'b', 'approved');
  await repos.scripts.update('b', (c) => ({ ...c, jobId: 'job_x1' }));
  await rejects(link(repos), 'JobAlreadyLinked');
  assert.equal(repos.scripts.get('a').status, 'approved');
});

test('guard reservation sống: trẻ (< MIN_ORPHAN_AGE_MS, không jobId) -> ExportStillInFlight cho release và link; cũ được; force + reason được và đánh dấu forced', async () => {
  assert.equal(MIN_ORPHAN_AGE_MS, 5 * 60 * 1000);
  const repos = await world();
  await scriptAt(repos, 'a', 'approved'); await orphanNoJob(repos);
  const young = () => '2026-12-12T00:04:59.000Z';
  await rejects(rel(repos, 'a', { now: young }), 'ExportStillInFlight');
  await rejects(link(repos, { now: young }), 'ExportStillInFlight');
  await rejects(rel(repos, 'a', { now: young, minAgeMs: 4 * 60 * 1000 + 59 * 1000 + 1000 }), 'ExportStillInFlight');
  await rejects(rel(repos, 'a', { now: young, force: true, reason: '  ' }), 'ReasonRequired');
  await rejects(link(repos, { now: young, force: true }), 'ReasonRequired');
  assert.equal(repos.scripts.get('a').status, 'approved');
  // force link
  const r = await link(repos, { now: young, force: true, reason: 'job đã có thật' });
  assert.equal(r.jobId, 'job_x1');
  const a = repos.scriptAudit.byScript('a').at(-1); assert.equal(a.forced, true); assert.equal(a.linkedJob, true);
  // force release trên script khác
  const r2 = await world(); await scriptAt(r2, 'a', 'approved'); await orphanNoJob(r2);
  await rel(r2, 'a', { now: young, force: true });
  const rows = fs.readFileSync(path.join(r2.dataDir, 'exports.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(rows.at(-1).event, 'released'); assert.equal(rows.at(-1).forced, true);
  // reservation đủ già: không cần force, không có cờ
  const r3 = await world(); await scriptAt(r3, 'a', 'approved'); await orphanNoJob(r3);
  await rel(r3, 'a');
  assert.equal(JSON.parse(fs.readFileSync(path.join(r3.dataDir, 'exports.jsonl'), 'utf8').trim().split('\n').at(-1)).forced, false);
});

test('reservation CÓ jobId: guard tuổi không áp dụng cho link (job_created); release vẫn ReleaseRefused', async () => {
  const repos = await world(); const lr = fake();
  await scriptAt(repos, 'a', 'approved');
  const broken = { ...repos, scriptAudit: { ...repos.scriptAudit, append: async () => { throw new Error('x'); } } };
  await assert.rejects(run(broken, lr, 'a'), (e) => e.code === 'ExportIncomplete');
  await rejects(rel(repos, 'a', { now: () => NOW }), 'ReleaseRefused');
  assert.equal((await linkExportedJob('a', { repos, actor: LAN, jobId: 'job_fake_1', readJob: lr.readJob, now: () => NOW })).jobId, 'job_fake_1');
});

test('release ghi một dòng audit của script (exportRelease, actor, lý do, forced)', async () => {
  const repos = await world();
  await scriptAt(repos, 'a', 'approved'); await orphanNoJob(repos);
  const n = repos.scriptAudit.byScript('a').length;
  await rel(repos, 'a');
  const rows = repos.scriptAudit.byScript('a'); assert.equal(rows.length, n + 1);
  const a = rows.at(-1); assert.equal(a.exportRelease, true); assert.deepEqual(a.actor, LAN); assert.match(a.reason, /kiểm tra/); assert.equal(a.from, 'approved'); assert.equal(a.to, 'approved');
  assert.equal(repos.scripts.get('a').status, 'approved');
});

// ---------- fix round 3 ----------
test('link-job đồng thời: hai script khác nhau cùng jobId -> đúng một thành công, bên kia JobAlreadyLinked', async () => {
  const repos = await world();
  await scriptAt(repos, 'a', 'approved'); await scriptAt(repos, 'b', 'approved');
  fs.writeFileSync(path.join(repos.dataDir, 'exports.jsonl'), ['a', 'b'].map((id) => `${JSON.stringify({ event: 'reserved', reservationId: `r_${id}`, scriptId: id, at: NOW, actor: LAN, templateId: '001', durationS: 30, demo: false, allowDemo: false })}\n`).join(''));
  const go = (id) => linkExportedJob(id, { repos, actor: LAN, jobId: 'job_x1', readJob: jobOf(), now: () => LATER });
  const res = await Promise.allSettled([go('a'), go('b')]);
  assert.equal(res.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(res.find((r) => r.status === 'rejected').reason.code, 'JobAlreadyLinked');
  assert.equal(repos.scripts.list().filter((x) => x.jobId === 'job_x1').length, 1);
});

test('link-job: job_created của reservation script KHÁC cùng jobId cũng tính là đã gắn', async () => {
  const repos = await world();
  await scriptAt(repos, 'a', 'approved'); await scriptAt(repos, 'b', 'approved'); await orphanNoJob(repos, 'a');
  fs.appendFileSync(path.join(repos.dataDir, 'exports.jsonl'), `${JSON.stringify({ event: 'reserved', reservationId: 'r_b', scriptId: 'b', at: NOW, actor: LAN, templateId: '001', durationS: 30 })}\n${JSON.stringify({ event: 'job_created', reservationId: 'r_b', scriptId: 'b', jobId: 'job_x1', at: NOW })}\n`);
  await rejects(link(repos), 'JobAlreadyLinked');
});

test('A2: exports.jsonl có dòng hỏng -> export từ chối (ExportsCorrupt), createJob KHÔNG được gọi', async () => {
  const repos = await world(); const lr = fake();
  await scriptAt(repos, 'a', 'approved'); await orphanNoJob(repos);
  const f = path.join(repos.dataDir, 'exports.jsonl');
  fs.writeFileSync(f, `{"event":"reserved","reservationId":"r1"\n${fs.readFileSync(f, 'utf8')}`); // dòng hỏng đứng trước
  await rejects(run(repos, lr, 'a'), 'ExportsCorrupt');
  assert.equal(lr.calls.length, 0);
  // dòng cuối dang dở cũng bị từ chối
  fs.writeFileSync(f, `${JSON.stringify({ event: 'reserved', reservationId: 'r2', scriptId: 'a' })}\n{"event":"relea`);
  await rejects(run(repos, lr, 'a'), 'ExportsCorrupt');
  assert.equal(lr.calls.length, 0);
});

test('C9: job.json tồn tại nhưng hỏng -> CorruptJob (không phải UnknownJob)', async () => {
  const repos = await world();
  await scriptAt(repos, 'a', 'approved'); await orphanNoJob(repos);
  await rejects(linkExportedJob('a', { repos, actor: LAN, jobId: 'job_x1', readJob: () => ({ corrupt: true }), now: () => LATER }), 'CorruptJob');
});
