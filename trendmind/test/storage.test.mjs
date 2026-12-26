import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readJson, writeJsonAtomic, withLock, appendJsonl, readJsonl, readJsonlStats } from '../src/storage/store.mjs';
import {
  CATEGORIES, CLAIM_KINDS, EVIDENCE_REQUIRED_KINDS, SourceSchema, DocumentSchema, TopicSchema,
  ClaimSchema, ScoreSchema, ScriptSchema, MetricSchema, JobRunSchema, AdjustmentSchema, PublicationSchema,
} from '../src/storage/schemas.mjs';
import { createRepos } from '../src/storage/repos.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'trendmind-test-'));
// Bắt log stderr để kiểm tra và giữ output test sạch.
async function captureStderr(fn) {
  const orig = process.stderr.write; const lines = [];
  process.stderr.write = (c) => { lines.push(String(c)); return true; };
  try { await fn(); } finally { process.stderr.write = orig; }
  return lines;
}
const NOW = '2026-12-12T00:00:00.000Z';

function doc(over = {}) {
  return {
    sourceId: 's1', url: 'https://example.com/a', title: 'A', retrievedAt: NOW,
    publishedAt: null, updatedAt: null, topicIds: [], excerpt: 'nội dung A', ...over,
  };
}

test('writeJsonAtomic không để lại file .tmp', async () => {
  const d = tmp(); const f = path.join(d, 'x.json');
  await writeJsonAtomic(f, { a: 1 });
  await writeJsonAtomic(f, { a: 2 });
  assert.deepEqual(readJson(f, null), { a: 2 });
  assert.deepEqual(fs.readdirSync(d), ['x.json']);
  assert.deepEqual(readJson(path.join(d, 'none.json'), []), []);
});

test('withLock: 20 tác vụ song song read→+1→write cho đúng 20', async () => {
  const d = tmp(); const f = path.join(d, 'n.json');
  await writeJsonAtomic(f, { n: 0 });
  await Promise.all(Array.from({ length: 20 }, () => withLock(f, async () => {
    const cur = readJson(f, { n: 0 });
    await new Promise((r) => setTimeout(r, 2));
    await writeJsonAtomic(f, { n: cur.n + 1 });
  })));
  assert.equal(readJson(f).n, 20);
  assert.equal(fs.existsSync(f + '.lock'), false);
});

test('withLock: bỏ khoá chết quá 30 giây', async () => {
  const d = tmp(); const f = path.join(d, 'n.json');
  fs.writeFileSync(f + '.lock', '99999');
  const old = new Date(Date.now() - 60_000);
  fs.utimesSync(f + '.lock', old, old);
  let r;
  const logs = await captureStderr(async () => { r = await withLock(f, async () => 'ok'); });
  assert.equal(r, 'ok');
  assert.match(logs.join(''), /khoá chết/);
});

test('withLock: lỗi trong fn vẫn nhả khoá', async () => {
  const d = tmp(); const f = path.join(d, 'n.json');
  await assert.rejects(withLock(f, async () => { throw new Error('boom'); }), /boom/);
  assert.equal(await withLock(f, async () => 1), 1);
});

test('hai tiến trình con node cùng ghi 50 dòng JSONL → đúng 100 dòng hợp lệ', async () => {
  const d = tmp(); const f = path.join(d, 'h.jsonl');
  const worker = path.join(HERE, 'fixtures', 'append-worker.mjs');
  const run = (tag) => new Promise((res, rej) => {
    const p = spawn(process.execPath, [worker, f, tag, '50'], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = ''; p.stderr.on('data', (c) => { err += c; });
    p.on('exit', (code) => (code === 0 ? res() : rej(new Error(`worker ${tag} exit ${code}: ${err}`))));
  });
  await Promise.all([run('a'), run('b')]);
  const raw = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean);
  assert.equal(raw.length, 100);
  for (const line of raw) JSON.parse(line);
  const recs = readJsonl(f);
  assert.equal(recs.filter((r) => r.tag === 'a').length, 50);
  assert.equal(recs.filter((r) => r.tag === 'b').length, 50);
});

test('readJsonl bỏ dòng cuối dang dở và đếm dòng hỏng giữa file', async () => {
  const d = tmp(); const f = path.join(d, 'h.jsonl');
  fs.writeFileSync(f, '{"a":1}\nNOT JSON\n{"a":2}\n{"a":3,"trunc');
  const logs = await captureStderr(async () => { readJsonl(f); });
  assert.match(logs.join(''), /"corrupt":1/);
  const st = readJsonlStats(f);
  assert.deepEqual(st.records, [{ a: 1 }, { a: 2 }]);
  assert.equal(st.corrupt, 1);
  assert.equal(st.truncatedTail, true);
  assert.deepEqual(readJsonl(path.join(d, 'none.jsonl')), []);
});

test('appendJsonl sau dòng cuối dang dở không làm hỏng bản ghi mới', async () => {
  const d = tmp(); const f = path.join(d, 'h.jsonl');
  fs.writeFileSync(f, '{"a":1}\n{"a":2,"trunc');
  await appendJsonl(f, { a: 3 });
  let recs;
  await captureStderr(async () => { recs = readJsonl(f); }); // dòng dang dở nay nằm giữa file → cảnh báo, không in ra
  assert.deepEqual(recs.filter((r) => r.a === 3), [{ a: 3 }]);
});

test('documents.add dedupe theo canonicalUrl và contentHash', async () => {
  const repos = await createRepos(tmp());
  const r1 = await repos.documents.add(doc({ url: 'https://example.com/a' }));
  assert.equal(r1.added, true);
  const r2 = await repos.documents.add(doc({ url: 'https://www.example.com/a?utm_source=a', excerpt: 'khác' }));
  assert.equal(r2.added, false);
  assert.equal(r2.id, r1.id);
  const r3 = await repos.documents.add(doc({ url: 'https://other.com/b' })); // cùng excerpt+title → cùng contentHash
  assert.equal(r3.added, false);
  assert.equal(r3.id, r1.id);
  const r4 = await repos.documents.add(doc({ url: 'https://other.com/c', title: 'C', excerpt: 'C' }));
  assert.equal(r4.added, true);
  assert.equal(repos.documents.list().length, 2);
  assert.equal(repos.documents.findByUrl('https://example.com/a?utm_medium=z').id, r1.id);
  assert.equal(repos.documents.get(r4.id).url, 'https://other.com/c');
  assert.equal(repos.documents.get(r4.id).schemaVersion, 1);
});

test('documents persist qua createRepos mới và đồng bộ giữa hai instance', async () => {
  const d = tmp();
  const a = await createRepos(d); const b = await createRepos(d);
  const r = await a.documents.add(doc());
  assert.equal(b.documents.get(r.id).title, 'A'); // b thấy ghi của a (đọc lại khi file đổi)
  const r2 = await b.documents.add(doc({ url: 'https://www.example.com/a/' }));
  assert.equal(r2.added, false);
});

test('claims.add: kind cần evidence phải có evidence; hypothesis thì không; documentId lạ bị từ chối', async () => {
  const repos = await createRepos(tmp());
  const { id: documentId } = await repos.documents.add(doc());
  const base = { topicId: 't1', text: 'X', confidence: 'medium', createdAt: NOW };
  await assert.rejects(repos.claims.add({ ...base, kind: 'verified_fact', evidence: [] }), /evidence/i);
  await assert.rejects(repos.claims.add({ ...base, kind: 'verified_fact' }), /evidence/i);
  await repos.claims.add({ ...base, kind: 'hypothesis', evidence: [] });
  await repos.claims.add({ ...base, kind: 'verified_fact', evidence: [{ documentId, quote: 'q' }] });
  await assert.rejects(
    repos.claims.add({ ...base, kind: 'verified_fact', evidence: [{ documentId: 'nope', quote: 'q' }] }),
    /documentId|không tồn tại/i,
  );
  assert.equal(repos.claims.byTopic('t1').length, 2);
  assert.equal(repos.claims.byTopic('zz').length, 0);
  // không ghi nửa chừng
  assert.equal(readJsonl(path.join(repos.dataDir, 'claims.jsonl')).length, 2);
});

test('EVIDENCE_REQUIRED_KINDS đúng theo spec', () => {
  assert.deepEqual([...EVIDENCE_REQUIRED_KINDS].sort(),
    ['company_announcement', 'independent_research', 'opinion', 'verified_fact']);
  for (const k of EVIDENCE_REQUIRED_KINDS) assert.ok(CLAIM_KINDS.includes(k));
  assert.equal(CATEGORIES.length, 6);
});

test('scores.history giữ thứ tự thêm và không có API sửa/xoá', async () => {
  const repos = await createRepos(tmp());
  const comp = { momentum: 1, growth: 2, business: 3, viral: 4, differentiation: 5, credibility: 6 };
  for (const total of [10, 20, 30]) {
    await repos.scores.append({ topicId: 't1', computedAt: NOW, configVersion: '1', components: comp, total, bucket: 'emerging', confidence: 'low', rationale: 'r' });
  }
  await repos.scores.append({ topicId: 't2', computedAt: NOW, configVersion: '1', components: comp, total: 99, bucket: 'emerging', confidence: 'low', rationale: 'r' });
  assert.deepEqual(repos.scores.history('t1').map((s) => s.total), [10, 20, 30]);
  assert.deepEqual(Object.keys(repos.scores).sort(), ['append', 'history']);
  await assert.rejects(repos.scores.append({ topicId: 't1', total: 500 }));
});

test('adjustments, runs, metrics, publications, sources, topics, scripts CRUD', async () => {
  const repos = await createRepos(tmp());
  await repos.adjustments.append({ topicId: 't1', component: 'growth', value: 80, reason: 'r', actor: 'huy', at: NOW });
  await assert.rejects(repos.adjustments.append({ topicId: 't1', component: 'nope', value: 80, reason: 'r', actor: 'a', at: NOW }));
  await assert.rejects(repos.adjustments.append({ topicId: 't1', component: 'growth', value: 180, reason: 'r', actor: 'a', at: NOW }));
  assert.equal(repos.adjustments.byTopic('t1').length, 1);

  await repos.runs.append({ id: 'r1', job: 'collect-daily', startedAt: '2026-12-12T01:00:00Z', status: 'ok', stats: {} });
  await repos.runs.append({ id: 'r2', job: 'collect-daily', startedAt: '2026-12-12T02:00:00Z', status: 'error', stats: {}, error: 'x' });
  await repos.runs.append({ id: 'r3', job: 'refresh', startedAt: '2026-12-12T03:00:00Z', status: 'ok', stats: {} });
  assert.equal(repos.runs.last('collect-daily').id, 'r2');
  assert.equal(repos.runs.last('none'), null);

  const m = { publicationId: 'p1', platform: 'youtube_shorts', capturedAt: NOW, views: 10, reach: null, avgWatchTimeS: null, retention: null, completionRate: null, likes: 1, comments: null, shares: null, saves: null, followersGained: null, source: 'manual' };
  await repos.metrics.append(m);
  await assert.rejects(repos.metrics.append({ ...m, platform: 'tiktok' }));
  assert.equal(repos.metrics.list().length, 1);
  assert.equal(repos.metrics.list({ publicationId: 'zz' }).length, 0);

  await repos.sources.upsert({ id: 's1', type: 'rss', name: 'N', url: 'https://example.com/feed', tier: 2, enabled: true, verified: false });
  await repos.sources.upsert({ id: 's1', type: 'rss', name: 'N2', url: 'https://example.com/feed', tier: 2, enabled: false, verified: true });
  assert.equal(repos.sources.list().length, 1);
  assert.equal(repos.sources.get('s1').name, 'N2');
  assert.equal(repos.sources.get('s1').failCount, 0);
  await assert.rejects(repos.sources.upsert({ id: 's2', type: 'rss', name: 'N', url: 'u', tier: 9, enabled: true, verified: true }));

  await repos.topics.upsert({ id: 't1', category: CATEGORIES[0], slug: 'a', title: 'A', status: 'approved' });
  assert.equal(repos.topics.get('t1').slug, 'a');
  assert.equal(repos.topics.get('zz'), null);

  const sc = { id: 'sc1', topicId: 't1', series: 'ai_radar', status: 'draft' };
  await repos.scripts.upsert(sc);
  await assert.rejects(repos.scripts.upsert({ ...sc, status: 'published' }));
  assert.equal(repos.scripts.get('sc1').status, 'draft');
  assert.equal(repos.scripts.list().length, 1);

  await repos.publications.upsert({ id: 'p1', scriptId: 'sc1', platform: 'youtube_shorts', url: 'https://youtu.be/x', publishedAt: NOW });
  assert.equal(repos.publications.list().length, 1);
  assert.equal(repos.publications.get('p1').scriptId, 'sc1');
});

test('upsert song song hai instance không mất bản ghi (re-read dưới khoá)', async () => {
  const d = tmp();
  const a = await createRepos(d); const b = await createRepos(d);
  const mk = (i) => ({ id: `s${i}`, type: 'rss', name: 'n', url: 'https://e.com/' + i, tier: 1, enabled: true, verified: true });
  await Promise.all(Array.from({ length: 10 }, (_, i) => (i % 2 ? a : b).sources.upsert(mk(i))));
  assert.equal(a.sources.list().length, 10);
  assert.equal(b.sources.list().length, 10);
});

test('schema: ScriptSchema từ chối status ngoài danh sách; mặc định schemaVersion 1', () => {
  const ok = ScriptSchema.parse({ id: 's', topicId: 't', status: 'pending_approval' });
  assert.equal(ok.schemaVersion, 1);
  for (const status of ['published', 'APPROVED', '', undefined]) {
    assert.equal(ScriptSchema.safeParse({ id: 's', topicId: 't', status }).success, false);
  }
  for (const status of ['draft', 'pending_approval']) {
    assert.equal(ScriptSchema.safeParse({ id: 's', topicId: 't', status }).success, true);
  }
  // approved/exported cần người duyệt thật (xem content.test.mjs cho ma trận đầy đủ)
  for (const status of ['approved', 'exported']) {
    assert.equal(ScriptSchema.safeParse({ id: 's', topicId: 't', status }).success, false);
    assert.equal(ScriptSchema.safeParse({ id: 's', topicId: 't', status, approvedBy: 'u', approvedByType: 'human', approvedAt: NOW }).success, true);
  }
  const s = ScriptSchema.parse({ id: 's', topicId: 't', status: 'draft', jobId: 'j', approvedBy: 'u', approvedAt: NOW, demo: true });
  assert.equal(s.demo, true);
});

test('schema: Source/Document/Topic/Metric/JobRun/Score/Adjustment/Publication cơ bản', () => {
  assert.equal(SourceSchema.safeParse({ id: 's', type: 'rss', name: 'n', url: 'u', tier: 0, enabled: true, verified: true }).success, false);
  assert.equal(DocumentSchema.safeParse({ id: 'd', sourceId: 's', url: 'https://a.com', canonicalUrl: 'https://a.com/', title: 't', publishedAt: null, updatedAt: null, retrievedAt: NOW, contentHash: 'h', topicIds: [], metrics: { stars: 5 } }).success, true);
  assert.equal(TopicSchema.safeParse({ id: 't', category: 'bad', slug: 's', title: 't', status: 'active' }).success, false);
  const base = { publicationId: 'p', platform: 'facebook_reels', capturedAt: NOW, views: 1, reach: 1, avgWatchTimeS: 1, retention: 1, completionRate: 1, likes: 1, comments: 1, shares: 1, saves: 1, followersGained: 1, source: 'csv' };
  assert.equal(MetricSchema.safeParse(base).success, true);
  assert.equal(MetricSchema.safeParse({ ...base, views: undefined }).success, false); // phải là number|null, không được thiếu
  assert.equal(MetricSchema.safeParse({ ...base, views: 'x' }).success, false);
  assert.equal(JobRunSchema.safeParse({ id: 'r', job: 'j', startedAt: NOW, status: 'weird', stats: {} }).success, false);
  assert.equal(ScoreSchema.safeParse({ id: 'x', topicId: 't', computedAt: NOW, configVersion: '1', components: { momentum: 1, growth: 1, business: 1, viral: 1, differentiation: 1, credibility: 101 }, total: 1, bucket: 'emerging', confidence: 'low', rationale: '' }).success, false);
  assert.equal(AdjustmentSchema.safeParse({ topicId: 't', component: 'viral', value: 50, reason: 'r', actor: 'a', at: NOW }).success, true);
  assert.equal(PublicationSchema.safeParse({ id: 'p', scriptId: 's', platform: 'instagram_reels', url: 'https://i.com', publishedAt: NOW }).success, true);
  assert.equal(ClaimSchema.safeParse({ id: 'c', topicId: 't', text: 'x', kind: 'prediction', confidence: 'low', evidence: [], createdAt: NOW }).success, true);
});

test('JSONL repo từ chối bản ghi không hợp lệ mà không ghi đĩa', async () => {
  const repos = await createRepos(tmp());
  await assert.rejects(repos.runs.append({ job: 'x' }));
  assert.equal(fs.existsSync(path.join(repos.dataDir, 'runs.jsonl')), false);
});

test('withLock: hết thời gian chờ KHÔNG xoá khoá của người đang giữ', async () => {
  const d = tmp(); const f = path.join(d, 'n.json');
  fs.writeFileSync(f + '.lock', 'other-holder');
  await assert.rejects(withLock(f, async () => 'x', { timeoutMs: 80 }), /hết thời gian/);
  assert.equal(fs.readFileSync(f + '.lock', 'utf8'), 'other-holder');
});

test('withLock: gỡ khoá chết không lấy nhầm khoá mới thay vào giữa stat và rename', async () => {
  const d = tmp(); const f = path.join(d, 'n.json'); const lock = f + '.lock';
  fs.writeFileSync(lock, 'stale-owner');
  const old = new Date(Date.now() - 60_000); fs.utimesSync(lock, old, old);
  let swapped = false; let ranInside = false;
  // Mô phỏng race: sau khi A đã stat khoá chết, B gỡ nó và tạo khoá sống mới.
  const hook = async () => {
    if (swapped) return; swapped = true;
    fs.rmSync(lock); fs.writeFileSync(lock, 'fresh-owner');
  };
  await assert.rejects(
    withLock(f, async () => { ranInside = true; }, { timeoutMs: 150, onStaleSeen: hook }),
    /hết thời gian/,
  );
  assert.equal(ranInside, false, 'không được vào vùng găng khi khoá sống còn đó');
  assert.equal(fs.readFileSync(lock, 'utf8'), 'fresh-owner', 'khoá sống phải còn nguyên');
});

test('withLock: nhả khoá sau khi bị chiếm không xoá khoá của chủ mới', async () => {
  const d = tmp(); const f = path.join(d, 'n.json'); const lock = f + '.lock';
  await withLock(f, async () => {
    fs.rmSync(lock); fs.writeFileSync(lock, 'new-owner'); // khoá bị coi là chết và người khác chiếm
  });
  assert.equal(fs.readFileSync(lock, 'utf8'), 'new-owner');
});

test('readJsonl(file, out) báo số dòng hỏng mà không đổi kiểu trả về', async () => {
  const d = tmp(); const f = path.join(d, 'h.jsonl');
  fs.writeFileSync(f, '{"a":1}\nBAD\n{"a":2}\n');
  const out = {}; let recs;
  await captureStderr(async () => { recs = readJsonl(f, out); });
  assert.equal(recs.length, 2);
  assert.equal(out.corrupt, 1);
  assert.equal(out.truncatedTail, false);
});

test('withLock: mô hình 3 bên - người thứ ba không vào được khi khoá sống đã thay thế khoá chết', async () => {
  const d = tmp(); const f = path.join(d, 'n.json'); const lock = f + '.lock';
  fs.writeFileSync(lock, 'stale-owner');
  const old = new Date(Date.now() - 60_000); fs.utimesSync(lock, old, old);
  let thirdEntered = false; let thirdErr = null; let swapped = false;
  const hook = async () => {
    if (swapped) return; swapped = true;
    // B gỡ khoá chết và tạo khoá sống, rồi C (người thứ ba) thử vào ngay trong lúc A còn giữ claim.
    fs.rmSync(lock); fs.writeFileSync(lock, 'fresh-owner-B');
    // C là tiến trình khác: dùng đúng primitive của acquire (open 'wx'); phải thất bại vì khoá sống còn đó.
    try { fs.closeSync(fs.openSync(lock, 'wx')); thirdEntered = true; } catch (e) { thirdErr = e; }
  };
  await assert.rejects(withLock(f, async () => {}, { timeoutMs: 200, onStaleSeen: hook }), /hết thời gian/);
  assert.equal(thirdEntered, false);
  assert.equal(thirdErr.code, 'EEXIST');
  assert.equal(fs.readFileSync(lock, 'utf8'), 'fresh-owner-B');
  assert.equal(fs.existsSync(lock + '.reclaim'), false, 'claim phải được nhả');
});

test('withLock: claim tươi chặn gỡ khoá chết; claim chết được dọn; file .stale.* sót được dọn', async () => {
  const d = tmp(); const f = path.join(d, 'n.json'); const lock = f + '.lock';
  const old = new Date(Date.now() - 60_000);
  fs.writeFileSync(lock, 'stale-owner'); fs.utimesSync(lock, old, old);
  fs.writeFileSync(lock + '.reclaim', 'other-claimer'); // claim tươi của người khác
  await assert.rejects(withLock(f, async () => {}, { timeoutMs: 100 }), /hết thời gian/);
  assert.equal(fs.readFileSync(lock, 'utf8'), 'stale-owner', 'không được gỡ khi người khác giữ claim');
  fs.utimesSync(lock + '.reclaim', old, old); // claim chết
  const leftover = lock + '.stale.1.1'; fs.writeFileSync(leftover, 'x'); fs.utimesSync(leftover, old, old);
  let r; await captureStderr(async () => { r = await withLock(f, async () => 'ok', { timeoutMs: 2000 }); });
  assert.equal(r, 'ok');
  assert.equal(fs.existsSync(leftover), false);
  assert.equal(fs.existsSync(lock + '.reclaim'), false);
});

test('A1: linkTopics trên documents.jsonl có dòng hỏng + dòng cuối dang dở: sao lưu bản gốc, giữ dòng tốt', async () => {
  const dir = tmp(); const repos = await createRepos(dir);
  await repos.documents.add(doc({ url: 'https://example.com/a1', title: 'A1' }));
  await repos.documents.add(doc({ url: 'https://example.com/b1', title: 'B1' }));
  const f = path.join(dir, 'documents.jsonl');
  const lines = fs.readFileSync(f, 'utf8').trimEnd().split('\n');
  fs.writeFileSync(f, `${lines[0]}\n{"hỏng giữa file\n${lines[1]}\n{"dang dở`);
  const fresh = await createRepos(dir);
  assert.deepEqual(fresh.corruptLines().documents, { corrupt: 1, truncatedTail: true });
  const orig = fs.readFileSync(f, 'utf8');
  const warns = await captureStderr(async () => { await fresh.documents.linkTopic(JSON.parse(lines[0]).id, 'topic_x'); });
  const backups = fs.readdirSync(dir).filter((n) => n.startsWith('documents.jsonl.corrupt-'));
  assert.equal(backups.length, 1);
  assert.equal(fs.readFileSync(path.join(dir, backups[0]), 'utf8'), orig);
  assert.ok(fs.readFileSync(path.join(dir, backups[0]), 'utf8').includes('hỏng giữa file'));
  assert.equal(readJsonlStats(f).records.length, 2);
  assert.ok(warns.some((l) => l.includes('đã sao lưu')));
});

test('C8: hết thời gian chờ khoá có code LOCK_TIMEOUT; lỗi của fn() không bị che', async () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tm-lock-')), 'a.json');
  const hold = withLock(f, async () => { await new Promise((r) => setTimeout(r, 300)); });
  await new Promise((r) => setTimeout(r, 30));
  // hàng đợi trong tiến trình: giả lập tiến trình khác giữ khoá bằng file .lock tươi
  const other = path.join(path.dirname(f), 'b.json');
  fs.writeFileSync(`${other}.lock`, 'pid.other');
  await assert.rejects(withLock(other, async () => 1, { timeoutMs: 60, staleMs: 60_000 }), (e) => e.code === 'LOCK_TIMEOUT');
  await hold;
  await assert.rejects(withLock(f, async () => { throw new Error('gốc'); }), /gốc/);
});
