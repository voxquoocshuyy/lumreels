import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRepos } from '../src/storage/repos.mjs';
import { runCollector } from '../src/collectors/base.mjs';
import { createFeedCollector } from '../src/collectors/feed.mjs';
import { addManualItem } from '../src/collectors/manual.mjs';

const FX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const NOW = '2026-12-12T00:00:00.000Z';
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'trendmind-ingest-'));
const src = (id, extra = {}) => ({ id, type: 'rss', name: id, url: 'https://fixture.example/feed', tier: 2, enabled: true, verified: true, failCount: 0, ...extra });
async function quiet(fn) {
  const orig = process.stderr.write; const lines = [];
  process.stderr.write = (c) => { lines.push(String(c)); return true; };
  try { return { value: await fn(), lines }; } finally { process.stderr.write = orig; }
}
const rssHttp = { get: async () => ({ status: 200, text: fs.readFileSync(path.join(FX, 'rss.xml'), 'utf8'), headers: {}, notModified: false }) };
const col = (id, items, err) => ({ id, kind: 'test', async *fetch() { for (const i of items) yield i; if (err) throw err; } });
const raw = (url, title = 't', extra = {}) => ({ url, title, publishedAt: null, updatedAt: null, ...extra });

test('chạy hai lần cùng feed: lần hai added:0, duplicates:N; hai URL tracking cùng bài -> 1 (Review Focus 2)', async () => {
  const repos = await createRepos(tmp());
  await repos.sources.upsert(src('feed-fx'));
  const c = createFeedCollector({ id: 'feed-fx', url: 'https://fixture.example/rss.xml' });
  const r1 = await runCollector(c, { repos, http: rssHttp, now: () => NOW });
  // 6 item hợp lệ, trong đó posts/one xuất hiện 2 lần (utm/www/http/frag/"/") -> 5 mới + 1 trùng
  assert.deepEqual({ f: r1.fetched, a: r1.added, d: r1.duplicates, s: r1.skipped }, { f: 6, a: 5, d: 1, s: 0 });
  assert.equal(r1.error, undefined);
  const r2 = await runCollector(c, { repos, http: rssHttp, now: () => NOW });
  assert.deepEqual({ a: r2.added, d: r2.duplicates }, { a: 0, d: 6 });
  assert.equal(repos.documents.list().length, 5);
});

test('document ghi đúng trường: canonicalUrl, retrievedAt, sourceId, publishedAt null (Review Focus 1)', async () => {
  const repos = await createRepos(tmp());
  await repos.sources.upsert(src('s1'));
  await runCollector(col('s1', [raw('http://www.x.example/a/?utm_source=z#f', 'A', { metrics: { stars: 5 }, excerpt: 'ex' })]), { repos, http: null, now: () => NOW });
  const d = repos.documents.list()[0];
  assert.equal(d.sourceId, 's1'); assert.equal(d.canonicalUrl, 'https://x.example/a');
  assert.equal(d.retrievedAt, NOW); assert.equal(d.publishedAt, null); assert.equal(d.updatedAt, null);
  assert.deepEqual(d.metrics, { stars: 5 }); assert.deepEqual(d.topicIds, []);
  assert.ok(/^[0-9a-f]{64}$/.test(d.contentHash));
});

test('item hỏng -> skipped có log lý do, không throw; item tốt vẫn vào', async () => {
  const repos = await createRepos(tmp());
  await repos.sources.upsert(src('s1'));
  const { value: r, lines } = await quiet(() => runCollector(
    col('s1', [raw('not a url'), raw('ftp://x.example/a'), { url: 'https://x.example/ok', title: '' }, raw('https://x.example/good', 'Good')]),
    { repos, http: null, now: () => NOW }));
  assert.deepEqual({ f: r.fetched, a: r.added, s: r.skipped }, { f: 4, a: 1, s: 3 });
  assert.equal(r.error, undefined);
  assert.equal(lines.filter((l) => l.includes('"level":"warn"')).length, 3);
});

test('thành công: lastOkAt, failCount về 0, JobRun ok', async () => {
  const repos = await createRepos(tmp());
  await repos.sources.upsert(src('s1', { failCount: 3, lastError: 'old' }));
  const r = await runCollector(col('s1', [raw('https://x.example/1')]), { repos, http: null, now: () => NOW });
  const s = repos.sources.get('s1');
  assert.equal(s.lastOkAt, NOW); assert.equal(s.failCount, 0); assert.ok(!s.lastError);
  const run = repos.runs.last('collect:s1');
  assert.equal(run.status, 'ok'); assert.equal(run.stats.added, 1); assert.equal(r.error, undefined);
});

test('collector throw: error set, failCount +1, JobRun error, không throw ra ngoài', async () => {
  const repos = await createRepos(tmp());
  await repos.sources.upsert(src('s1', { failCount: 1 }));
  const { value: r, lines } = await quiet(() => runCollector(col('s1', [], new Error('boom')), { repos, http: null, now: () => NOW }));
  assert.ok(lines.some((l) => l.includes('collector lỗi')));
  assert.equal(r.error, 'boom');
  const s = repos.sources.get('s1');
  assert.equal(s.failCount, 2); assert.equal(s.lastError, 'boom');
  assert.equal(repos.runs.last('collect:s1').status, 'error');
  // lỗi một nguồn không dừng nguồn khác
  await repos.sources.upsert(src('s2'));
  const r2 = await runCollector(col('s2', [raw('https://x.example/2')]), { repos, http: null, now: () => NOW });
  assert.equal(r2.added, 1);
});

test('lỗi giữa chừng sau khi đã thêm item -> JobRun partial, vẫn error + failCount+1', async () => {
  const repos = await createRepos(tmp());
  await repos.sources.upsert(src('s1'));
  const { value: r } = await quiet(() => runCollector(col('s1', [raw('https://x.example/1')], new Error('mid')), { repos, http: null, now: () => NOW }));
  assert.equal(r.added, 1); assert.equal(r.error, 'mid');
  assert.equal(repos.runs.last('collect:s1').status, 'partial');
  assert.equal(repos.sources.get('s1').failCount, 1);
});

test('source không tồn tại: không bịa source, không ingest, error "unknown source"', async () => {
  const repos = await createRepos(tmp());
  const r = await runCollector(col('ghost', [raw('https://x.example/1')]), { repos, http: null, now: () => NOW });
  assert.match(r.error, /unknown source/);
  assert.equal(repos.documents.list().length, 0);
  assert.equal(repos.sources.get('ghost'), null);
  assert.equal(repos.runs.last('collect:ghost').status, 'error');
});

test('addManualItem: tạo source manual, document; trùng -> added:false; URL xấu -> throw', async () => {
  const repos = await createRepos(tmp());
  const a = await addManualItem(repos, { url: 'https://www.x.example/post?utm_source=a', title: 'Manual', note: 'ghi chú', publishedAt: '2026-12-01' });
  assert.equal(a.added, true);
  const s = repos.sources.get('manual');
  assert.deepEqual({ t: s.type, tier: s.tier, en: s.enabled, v: s.verified }, { t: 'manual', tier: 3, en: true, v: true });
  const d = repos.documents.get(a.id);
  assert.equal(d.sourceId, 'manual'); assert.equal(d.excerpt, 'ghi chú'); assert.equal(d.publishedAt, '2026-12-01T00:00:00.000Z');
  const b = await addManualItem(repos, { url: 'http://x.example/post/', title: 'Manual again' });
  assert.equal(b.added, false); assert.equal(b.id, a.id);
  await assert.rejects(addManualItem(repos, { url: 'javascript:alert(1)', title: 'x' }));
  await assert.rejects(addManualItem(repos, { url: 'https://x.example/ok', title: '  ' }));
  const c = await addManualItem(repos, { url: 'https://x.example/nodate', title: 'N' });
  assert.equal(repos.documents.get(c.id).publishedAt, null);
});

test('cùng title, không excerpt, khác URL -> cả hai được thêm (không mất dữ liệu)', async () => {
  const repos = await createRepos(tmp());
  await repos.sources.upsert(src('s1'));
  const r = await runCollector(col('s1', [raw('https://x.example/week/1', 'Weekly update'), raw('https://x.example/week/2', 'Weekly update')]), { repos, http: null, now: () => NOW });
  assert.deepEqual({ a: r.added, d: r.duplicates }, { a: 2, d: 0 });
  const r2 = await runCollector(col('s1', [raw('https://www.x.example/week/1?utm_source=q', 'Weekly update')]), { repos, http: null, now: () => NOW });
  assert.equal(r2.duplicates, 1);
});

test('URL có token trong query không lọt vào lastError, runs.error hay log', async () => {
  const repos = await createRepos(tmp());
  await repos.sources.upsert(src('s1'));
  const { createHttp } = await import('../src/util/http.mjs');
  const http = createHttp({ fetchImpl: async () => new Response('x', { status: 500 }), sleep: async () => {}, maxRetries: 1 });
  const c = createFeedCollector({ id: 's1', url: 'https://user:pw9@example.com/feed?token=SECRET123#frag' });
  const { value: r, lines } = await quiet(() => runCollector(c, { repos, http, now: () => NOW }));
  assert.match(r.error, /500/);
  const all = JSON.stringify([r, repos.sources.get('s1'), repos.runs.last('collect:s1')]) + lines.join('');
  assert.ok(!all.includes('SECRET123')); assert.ok(!all.includes('pw9')); assert.ok(all.includes('example.com/feed'));
  assert.ok(repos.sources.get('s1').lastError.length <= 300);
  // lỗi dài bị cắt 300
  const long = await quiet(() => runCollector(col('s1', [], new Error('x'.repeat(2000))), { repos, http: null, now: () => NOW }));
  assert.ok(repos.sources.get('s1').lastError.length <= 300 && long.value.error.length <= 300);
});

test('runCollector không bao giờ throw, kể cả khi ghi trạng thái hỏng', async () => {
  const repos = await createRepos(tmp());
  await repos.sources.upsert(src('s1'));
  const broken = { ...repos, sources: { ...repos.sources, upsert: async () => { throw new Error('disk full'); } }, runs: { ...repos.runs, append: async () => { throw new Error('disk full'); } } };
  const { value: r } = await quiet(() => runCollector(col('s1', [raw('https://x.example/1')]), { repos: broken, http: null, now: () => NOW }));
  assert.match(r.error, /state write failed/);
  assert.equal(r.added, 1);
});

test('C5: status theo fetched (partial khi có item dù added=0), feed 0 item = partial, ghi source lỗi = partial, truncated vào kết quả', async () => {
  const repos = await createRepos(tmp());
  await repos.sources.upsert(src('dup'));
  await repos.documents.add({ sourceId: 'dup', url: 'https://x.example/a', canonicalUrl: 'https://x.example/a', title: 'a', publishedAt: null, updatedAt: null, retrievedAt: NOW, contentHash: 'h', topicIds: [] }).catch(() => {});
  // có item (trùng, added=0) rồi lỗi: partial vì fetched>0
  const r1 = (await quiet(() => runCollector(col('dup', [raw('https://x.example/a')], new Error('boom')), { repos, now: () => NOW }))).value;
  assert.equal(r1.status, 'partial'); assert.equal(r1.added, 0);
  assert.equal(repos.runs.last('collect:dup').status, 'partial');
  // fetched=0 + lỗi thường = error
  const r2 = (await quiet(() => runCollector(col('dup', [], new Error('x')), { repos, now: () => NOW }))).value;
  assert.equal(r2.status, 'error');
  // feed trả 0 item (không phải 304) = partial với lỗi rõ
  await repos.sources.upsert(src('empty'));
  const emptyHttp = { get: async () => ({ status: 200, text: '<rss><channel><title>T</title></channel></rss>', headers: {}, notModified: false }) };
  const r3 = (await quiet(() => runCollector(createFeedCollector({ id: 'empty', url: 'https://fixture.example/e.xml' }), { repos, http: emptyHttp, now: () => NOW }))).value;
  assert.equal(r3.status, 'partial'); assert.match(r3.error, /feed parsed to 0 items/);
  // 304 = ok
  const nm = { get: async () => ({ status: 304, text: '', headers: {}, notModified: true }) };
  assert.equal((await quiet(() => runCollector(createFeedCollector({ id: 'empty', url: 'https://fixture.example/e.xml' }), { repos, http: nm, now: () => NOW }))).value.status, 'ok');
  // vượt 500 item: cờ truncated
  const many = `<rss><channel>${Array.from({ length: 520 }, (_, i) => `<item><title>t${i}</title><link>https://m.example/${i}</link></item>`).join('')}</channel></rss>`;
  await repos.sources.upsert(src('many'));
  const r4 = (await quiet(() => runCollector(createFeedCollector({ id: 'many', url: 'https://fixture.example/m.xml' }), { repos, http: { get: async () => ({ status: 200, text: many, headers: {}, notModified: false }) }, now: () => NOW }))).value;
  assert.equal(r4.truncated, true); assert.equal(r4.fetched, 500); assert.equal(repos.runs.last('collect:many').stats.truncated, true);
  // ghi source lỗi sau khi lấy xong: partial, không phải ok
  await repos.sources.upsert(src('sw'));
  const broken = { ...repos, sources: { ...repos.sources, upsert: async () => { throw new Error('disk full'); } } };
  const r5 = (await quiet(() => runCollector(col('sw', [raw('https://sw.example/1')]), { repos: broken, now: () => NOW }))).value;
  assert.equal(r5.status, 'partial'); assert.match(r5.error, /state write failed/);
});
