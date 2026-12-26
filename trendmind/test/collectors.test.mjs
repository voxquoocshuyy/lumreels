import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseHnItem, createHackerNewsCollector } from '../src/collectors/hackernews.mjs';
import { parseArxiv, createArxivCollector } from '../src/collectors/arxiv.mjs';
import { parseGithubSearch, createGithubCollector } from '../src/collectors/github.mjs';

const FX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const read = (n) => fs.readFileSync(path.join(FX, n), 'utf8');
const hn = JSON.parse(read('hn-items.json'));
const collect = async (c, ctx = {}) => { const a = []; for await (const x of c.fetch(ctx)) a.push(x); return a; };

// http giả: map url -> text | Error | {text, headers}; ghi lại lời gọi
function fakeHttp(map) {
  const calls = [];
  return {
    calls,
    async get(url, opts = {}) {
      calls.push({ url, opts });
      const k = [...Object.keys(map)].find((p) => url.startsWith(p));
      if (k === undefined) throw new Error(`unexpected ${url}`);
      const v = typeof map[k] === 'function' ? map[k](url) : map[k];
      if (v instanceof Error) throw v;
      return typeof v === 'string' ? { status: 200, text: v, headers: {} } : { status: 200, headers: {}, ...v };
    },
  };
}
const hnHttp = (over = {}) => {
  const map = { 'https://hacker-news.firebaseio.com/v0/topstories.json': JSON.stringify(hn.topstories) };
  for (const [id, it] of Object.entries(hn.items)) map[`https://hacker-news.firebaseio.com/v0/item/${id}.json`] = JSON.stringify(it);
  return fakeHttp({ ...map, ...over });
};

test('parseHnItem: url gốc, fallback link HN, metrics, thời gian', () => {
  const a = parseHnItem(hn.items['9001']);
  assert.equal(a.url, 'https://fixture.example/agent-toolkit?utm_source=hn');
  assert.equal(a.publisher, 'Hacker News');
  assert.equal(a.publishedAt, '2025-12-11T08:00:00.000Z');
  assert.deepEqual(a.metrics, { points: 320, comments: 85 });
  assert.equal(parseHnItem(hn.items['9002']).url, 'https://news.ycombinator.com/item?id=9002');
  assert.equal(parseHnItem(hn.items['9006']).publishedAt, null);
  assert.equal(parseHnItem({ ...hn.items['9001'], time: 1e15 }).publishedAt, null);
  assert.equal(parseHnItem({ ...hn.items['9001'], time: 1.5 }).publishedAt, null);
});

test('parseHnItem: bỏ dead/deleted/không phải story/rác', () => {
  for (const k of ['9004', '9005']) assert.equal(parseHnItem(hn.items[k]), null);
  assert.equal(parseHnItem({ ...hn.items['9001'], deleted: true }), null);
  assert.equal(parseHnItem(null), null);
  assert.equal(parseHnItem({ id: 1, type: 'story' }), null);
});

test('HN collector: lọc minPoints mặc định 50, bỏ dead/job', async () => {
  const items = await collect(createHackerNewsCollector({ http: hnHttp() }));
  assert.deepEqual(items.map((i) => i.title), ['Show HN: Fixture AI agent toolkit', 'Ask HN: Fixture question without url', 'Fixture story without time']);
});

test('HN collector: minPoints và keywords (không phân biệt hoa thường)', async () => {
  const c = createHackerNewsCollector({ http: hnHttp(), minPoints: 100, keywords: ['AGENT'] });
  assert.deepEqual((await collect(c)).map((i) => i.metrics.points), [320]);
  const none = await collect(createHackerNewsCollector({ http: hnHttp(), keywords: ['zzz-nope'] }));
  assert.equal(none.length, 0);
});

test('HN collector: limit giới hạn số item lấy, đồng thời <= 5', async () => {
  let active = 0; let peak = 0;
  const ids = Array.from({ length: 30 }, (_, i) => i + 1);
  const http = {
    calls: 0,
    async get(url) {
      http.calls++;
      if (url.endsWith('topstories.json')) return { text: JSON.stringify(ids) };
      active++; peak = Math.max(peak, active);
      await new Promise((r) => setImmediate(r));
      active--;
      const id = Number(/item\/(\d+)/.exec(url)[1]);
      return { text: JSON.stringify({ id, type: 'story', title: `t${id}`, score: 99, time: 1765440000 }) };
    },
  };
  const items = await collect(createHackerNewsCollector({ http, limit: 12 }));
  assert.equal(items.length, 12);
  assert.equal(http.calls, 13);
  assert.ok(peak <= 5 && peak > 1, `peak=${peak}`);
});

test('HN collector: item lỗi bị bỏ qua; tất cả lỗi thì throw', async () => {
  const warn = []; const orig = process.stderr.write;
  process.stderr.write = (s) => { warn.push(String(s)); return true; };
  try {
    const some = hnHttp({ 'https://hacker-news.firebaseio.com/v0/item/9001.json': new Error('boom') });
    // item lỗi không làm mất item tốt nhưng PHẢI lộ ra bằng lỗi cuối (runCollector ghi partial)
    const got = []; await assert.rejects((async () => { for await (const x of createHackerNewsCollector({ http: some }).fetch({})) got.push(x); })(), /HN: 1\/\d+ lần lấy item lỗi/);
    assert.equal(got.length, 2);
    const all = fakeHttp({ 'https://hacker-news.firebaseio.com/v0/topstories.json': '[1,2]', 'https://hacker-news.firebaseio.com/v0/item/': new Error('down') });
    await assert.rejects(collect(createHackerNewsCollector({ http: all })), /toàn bộ 2/);
  } finally { process.stderr.write = orig; }
  assert.ok(warn.some((l) => l.includes('HN: bỏ qua item lỗi')));
});

test('parseArxiv: title gọn, abs https không phiên bản, tác giả, ngày, excerpt', () => {
  const [a, b] = parseArxiv(read('arxiv.xml'));
  assert.equal(parseArxiv(read('arxiv.xml')).length, 2);
  assert.equal(a.title, 'Fixture Paper on Agents');
  assert.equal(a.url, 'https://arxiv.org/abs/2612.00001');
  assert.equal(a.publisher, 'arXiv');
  assert.equal(a.author, 'Ada Fixture et al.');
  assert.equal(a.publishedAt, '2026-12-09T09:00:00.000Z');
  assert.equal(a.updatedAt, '2026-12-11T10:00:00.000Z');
  assert.equal(a.excerpt, 'A fixture abstract spanning lines.');
  assert.equal(b.author, 'Solo Fixture');
});

test('parseArxiv: excerpt cắt 500 ký tự; đầu vào rác không throw', () => {
  const long = `<feed><entry><title>T</title><link href="http://arxiv.org/abs/1/v1" rel="alternate"/><summary>${'x'.repeat(2000)}</summary></entry></feed>`;
  assert.equal(parseArxiv(long)[0].excerpt.length, 500);
  assert.deepEqual(parseArxiv(''), []);
  assert.deepEqual(parseArxiv('<entry>' + '<entry>'.repeat(1000)), []);
});

test('arXiv collector: URL mã hoá đúng, keywords AND, giãn >= 3000ms giữa các lần', async () => {
  const sleeps = []; const order = [];
  const http = fakeHttp({ 'https://export.arxiv.org/api/query': (u) => { order.push('get'); return read('arxiv.xml'); } });
  const sleep = async (ms) => { sleeps.push(ms); order.push('sleep'); };
  const c = createArxivCollector({ http, categories: ['cs.AI', 'cs.LG'], keywords: ['agent "x"', 'llm'], maxResults: 7, sleep });
  const items = await collect(c);
  assert.equal(items.length, 2); // trùng giữa hai truy vấn được khử
  assert.deepEqual(order, ['get', 'sleep', 'get']);
  assert.ok(sleeps.every((m) => m >= 3000));
  const u = new URL(http.calls[0].url);
  assert.equal(u.searchParams.get('search_query'), 'cat:cs.AI AND all:"agent  x" AND all:"llm"');
  assert.equal(u.searchParams.get('sortBy'), 'submittedDate');
  assert.equal(u.searchParams.get('sortOrder'), 'descending');
  assert.equal(u.searchParams.get('max_results'), '7');
  assert.equal(new URL(http.calls[1].url).searchParams.get('search_query').startsWith('cat:cs.LG'), true);
});

test('parseGithubSearch: map trường, bỏ repo thiếu url', () => {
  const items = parseGithubSearch(JSON.parse(read('github-search.json')));
  assert.equal(items.length, 2);
  const [a, b] = items;
  assert.equal(a.title, 'fixture-org/agent-kit');
  assert.equal(a.url, 'https://github.com/fixture-org/agent-kit');
  assert.equal(a.publisher, 'GitHub');
  assert.equal(a.publishedAt, '2026-01-05T08:00:00.000Z');
  assert.equal(a.updatedAt, '2026-12-11T07:00:00.000Z');
  assert.equal(a.excerpt, 'Fixture repo description');
  assert.deepEqual(a.metrics, { stars: 4200, forks: 310 });
  assert.equal(b.excerpt, undefined);
  assert.deepEqual(parseGithubSearch(null), []);
});

test('GitHub collector: Authorization chỉ khi có token; header chuẩn; query mã hoá', async () => {
  const body = read('github-search.json');
  const h1 = fakeHttp({ 'https://api.github.com/search/repositories': body });
  await collect(createGithubCollector({ http: h1, queries: ['topic:ai pushed:>2026-01-01'], perPage: 5 }));
  const hd = h1.calls[0].opts.headers;
  assert.equal(hd.Accept, 'application/vnd.github+json');
  assert.equal(hd['X-GitHub-Api-Version'], '2022-11-28');
  assert.equal('Authorization' in hd, false);
  const u = new URL(h1.calls[0].url);
  assert.equal(u.searchParams.get('q'), 'topic:ai pushed:>2026-01-01');
  assert.equal(u.searchParams.get('sort'), 'stars');
  assert.equal(u.searchParams.get('per_page'), '5');
  const h2 = fakeHttp({ 'https://api.github.com/search/repositories': body });
  await collect(createGithubCollector({ http: h2, token: 'ghp_faketoken123456', queries: ['a'] }));
  assert.equal(h2.calls[0].opts.headers.Authorization, 'Bearer ghp_faketoken123456');
});

test('GitHub collector: x-ratelimit-remaining 0 -> trả item đã có rồi dừng, báo reset ISO, không gọi tiếp', async () => {
  const reset = 1765500000;
  const http = fakeHttp({ 'https://api.github.com/search/repositories': { text: read('github-search.json'), headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) } } });
  const c = createGithubCollector({ http, token: 'ghp_faketoken123456', queries: ['a', 'b'] });
  const got = []; const orig = process.stderr.write; const logged = [];
  process.stderr.write = (s) => { logged.push(String(s)); return true; };
  try {
    await assert.rejects(async () => { for await (const x of c.fetch({})) got.push(x); }, (e) => {
      assert.ok(e.message.includes(new Date(reset * 1000).toISOString()), e.message);
      assert.ok(!e.message.includes('ghp_'));
      return true;
    });
  } finally { process.stderr.write = orig; }
  assert.ok(logged.every((l) => !l.includes('ghp_faketoken')));
  assert.equal(got.length, 2);
  assert.equal(http.calls.length, 1);
});

const quiet = async (fn) => { const orig = process.stderr.write; const logged = []; process.stderr.write = (x) => { logged.push(String(x)); return true; }; try { return [await fn(), logged]; } finally { process.stderr.write = orig; } };

test('GitHub collector: 429 hoặc 403 với remaining 0 -> rate limit + reset ISO, dừng sau 1 truy vấn', async () => {
  const { HttpError } = await import('../src/util/http.mjs');
  const reset = 1765500000;
  for (const [st, hd] of [[429, { 'x-ratelimit-reset': String(reset) }], [403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) }]]) {
    const e0 = new HttpError(st, 'https://api.github.com/search/repositories?q=x', undefined, undefined, hd);
    const http = fakeHttp({ 'https://api.github.com/search/repositories': e0 });
    await assert.rejects(collect(createGithubCollector({ http, queries: ['a', 'b'] })), (e) => /rate limit/.test(e.message) && e.message.includes(new Date(reset * 1000).toISOString()));
    assert.equal(http.calls.length, 1);
  }
  const h2 = fakeHttp({ 'https://api.github.com/search/repositories': new HttpError(429, 'https://api.github.com/x') });
  await assert.rejects(collect(createGithubCollector({ http: h2, queries: ['a'] })), /rate limit.*không rõ/);
});

test('GitHub collector: 403 không phải rate limit -> thông điệp trung tính', async () => {
  const { HttpError } = await import('../src/util/http.mjs');
  const http = fakeHttp({ 'https://api.github.com/search/repositories': new HttpError(403, 'https://api.github.com/x', undefined, undefined, { 'x-ratelimit-remaining': '17' }) });
  await assert.rejects(collect(createGithubCollector({ http, queries: ['a'] })), (e) => /HTTP 403 \(từ chối truy cập hoặc giới hạn tốc độ\)/.test(e.message) && !/^GitHub rate limit/.test(e.message));
});

test('GitHub: ngày được kiểm tra chặt, thiếu/sai -> null (không bao giờ là now)', () => {
  const base = { html_url: 'https://github.com/a/b', full_name: 'a/b' };
  const [x, y, z] = parseGithubSearch({ items: [{ ...base }, { ...base, created_at: 'hôm qua', pushed_at: '2026-13-45T00:00:00Z' }, { ...base, created_at: '2026-01-05T08:00:00Z' }] });
  assert.equal(x.publishedAt, null); assert.equal(x.updatedAt, null);
  assert.equal(y.publishedAt, null); assert.equal(y.updatedAt, null);
  assert.equal(z.publishedAt, '2026-01-05T08:00:00.000Z');
});

test('arXiv: thiếu <published> -> publishedAt null', () => {
  const xml = '<feed><entry><title>T</title><link href="http://arxiv.org/abs/2612.1/v1" rel="alternate"/></entry></feed>';
  const [a] = parseArxiv(xml.replace('2612.1/v1', '2612.00009v1'));
  assert.equal(a.publishedAt, null); assert.equal(a.updatedAt, null);
});

test('arXiv: chỉ nhận link abs; id kiểu cũ hep-th/9901001v2 bỏ phiên bản', () => {
  const mk1 = (href) => `<entry><title>T</title><link href="${href}" rel="alternate"/></entry>`;
  assert.equal(parseArxiv(`<feed>${mk1('http://arxiv.org/pdf/2612.00001v1')}</feed>`).length, 0);
  assert.equal(parseArxiv(`<feed>${mk1('javascript:alert(1)')}</feed>`).length, 0);
  assert.equal(parseArxiv(`<feed>${mk1('https://evil.example/abs/2612.00001')}</feed>`).length, 0);
  assert.equal(parseArxiv(`<feed>${mk1('http://arxiv.org/abs/hep-th/9901001v2')}</feed>`)[0].url, 'https://arxiv.org/abs/hep-th/9901001');
});

test('arXiv collector: gọi với retries 0; truy vấn lỗi -> vẫn chờ >=3000ms rồi truy vấn kế tiếp', async () => {
  let n = 0; const sleeps = []; const order = [];
  const http = { calls: [], async get(url, opts) { http.calls.push(opts); order.push('get'); if (++n === 1) throw new Error('HTTP 503'); return { text: read('arxiv.xml') }; } };
  const c = createArxivCollector({ http, categories: ['cs.AI', 'cs.LG'], sleep: async (ms) => { sleeps.push(ms); order.push('sleep'); } });
  const items = [];
  await quiet(() => assert.rejects(async () => { for await (const x of c.fetch({})) items.push(x); }, /1\/2 truy vấn lỗi/));
  assert.equal(items.length, 2);
  assert.deepEqual(order, ['get', 'sleep', 'get']);
  assert.ok(sleeps[0] >= 3000);
  assert.ok(http.calls.every((o) => o.retries === 0));
  const all = { async get() { throw new Error('down'); } };
  await quiet(() => assert.rejects(collect(createArxivCollector({ http: all, categories: ['cs.AI', 'cs.LG'], sleep: async () => {} })), /toàn bộ 2/));
});

test('arXiv collector: lỗi từng phần -> yield item tốt rồi throw n/N; runCollector ghi partial + failCount', async () => {
  const fs2 = await import('node:fs'); const os = await import('node:os');
  const { createRepos } = await import('../src/storage/repos.mjs');
  const { runCollector } = await import('../src/collectors/base.mjs');
  const repos = await createRepos(fs2.mkdtempSync(path.join(os.tmpdir(), 'trendmind-arx-')));
  await repos.sources.upsert({ id: 'arxiv', type: 'api', name: 'arXiv', url: 'https://export.arxiv.org/api/query', tier: 1, enabled: true, verified: true, failCount: 0 });
  let n = 0;
  const http = { async get() { if (++n === 2) throw new Error('HTTP 503'); return { text: read('arxiv.xml') }; } };
  const c = createArxivCollector({ http, categories: ['cs.AI', 'cs.LG', 'cs.CL'], sleep: async () => {} });
  const got = [];
  await quiet(() => assert.rejects(async () => { for await (const x of c.fetch({})) got.push(x); }, /arXiv: 1\/3 truy vấn lỗi \(.*503/));
  assert.equal(got.length, 2);
  n = 0;
  const [r] = await quiet(() => runCollector(c, { repos, http, now: () => '2026-12-12T00:00:00.000Z' }));
  assert.equal(r.added, 2); assert.match(r.error, /1\/3/);
  assert.equal(repos.sources.get('arxiv').failCount, 1);
  assert.ok(repos.sources.get('arxiv').lastError);
  assert.equal(repos.runs.last('collect:arxiv').status, 'partial');
});

test('url nguy hiểm (javascript:/data:) bị loại ở HN và GitHub', () => {
  const hnItem = (url) => parseHnItem({ ...hn.items['9001'], url });
  assert.equal(hnItem('javascript:alert(1)').url, 'https://news.ycombinator.com/item?id=9001');
  assert.equal(hnItem('data:text/html,x').url, 'https://news.ycombinator.com/item?id=9001');
  const gh = parseGithubSearch({ items: [{ full_name: 'a/b', html_url: 'javascript:alert(1)' }, { full_name: 'c/d', html_url: 'data:text/html,x' }] });
  assert.equal(gh.length, 0);
});

test('độ dài title/url/author bị chặn', () => {
  const a = parseHnItem({ ...hn.items['9001'], title: 'x'.repeat(900), by: 'y'.repeat(900), url: `https://a.example/${'z'.repeat(3000)}` });
  assert.equal(a.title.length, 500); assert.equal(a.author.length, 200);
  assert.equal(a.url, 'https://news.ycombinator.com/item?id=9001');
  const [g] = parseGithubSearch({ items: [{ full_name: 'n'.repeat(900), html_url: `https://github.com/${'z'.repeat(3000)}` }] });
  assert.equal(g, undefined);
  const [g2] = parseGithubSearch({ items: [{ full_name: 'n'.repeat(900), html_url: 'https://github.com/a/b', owner: { login: 'o'.repeat(900) } }] });
  assert.equal(g2.title.length, 500); assert.equal(g2.author.length, 200);
});

test('token không lọt vào URL, log hay lỗi', async () => {
  const { HttpError } = await import('../src/util/http.mjs');
  const TOKEN = 'ghp_TOKEN123abcdef';
  const body = read('github-search.json');
  const ok = fakeHttp({ 'https://api.github.com/search/repositories': { text: body, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1765500000' } } });
  const [err, logs] = await quiet(async () => { try { await collect(createGithubCollector({ http: ok, token: TOKEN, queries: ['a'] })); } catch (e) { return e; } });
  assert.ok(err instanceof Error);
  assert.ok(!ok.calls[0].url.includes(TOKEN));
  assert.ok(!err.message.includes(TOKEN) && !String(err.stack).includes(TOKEN));
  assert.ok(logs.every((l) => !l.includes(TOKEN)));
  const bad = fakeHttp({ 'https://api.github.com/search/repositories': new HttpError(403, 'https://api.github.com/search/repositories?q=a') });
  const [e2, l2] = await quiet(async () => { try { await collect(createGithubCollector({ http: bad, token: TOKEN, queries: ['a'] })); } catch (e) { return e; } });
  assert.ok(!e2.message.includes(TOKEN) && l2.every((l) => !l.includes(TOKEN)));
});

test('GitHub 403 kèm retry-after -> thông điệp nêu retry-after', async () => {
  const { HttpError } = await import('../src/util/http.mjs');
  const http = fakeHttp({ 'https://api.github.com/search/repositories': new HttpError(403, 'https://api.github.com/x', undefined, undefined, { 'retry-after': '60' }) });
  await assert.rejects(collect(createGithubCollector({ http, queries: ['a'] })), /403.*retry-after 60s/);
});
