import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createErrorState, performAction } from '../src/server/public/source-actions.js';
import { createRepos } from '../src/storage/repos.mjs';
import { loadConfig } from '../src/config/index.mjs';
import { startServer } from '../src/server/server.mjs';
import { loadCatalog, syncCatalog, reliabilityScore, buildCollectors, verifySource, addSource } from '../src/collectors/catalog.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'trendmind-cat-'));
const RSS = fs.readFileSync(new URL('./fixtures/rss.xml', import.meta.url), 'utf8');
const config = () => loadConfig({}, '/nonexistent.json');
const writeCat = (entries) => { const f = path.join(tmp(), 'c.json'); fs.writeFileSync(f, JSON.stringify(entries)); return f; };
const entry = (o = {}) => ({ id: 'a', type: 'rss', name: 'A', url: 'https://a.example/feed', tier: 2, enabled: false, verified: false, ...o });
// http giả: ghi lại URL đã gọi + tuỳ chọn.
const fakeHttp = (impl) => { const calls = []; return { calls, async get(url, opts) { calls.push({ url, opts }); return impl(url, opts); } }; };
const okHttp = () => fakeHttp(() => ({ text: RSS, headers: {} }));
const failHttp = () => fakeHttp(() => { throw new Error('boom'); });
const src = (o = {}) => ({ id: 's1', type: 'rss', name: 'S', url: 'https://s.example/feed', tier: 2, enabled: true, verified: true, failCount: 0, ...o });

describe('catalog.json thật', () => {
  const cat = loadCatalog();
  test('hợp lệ; chỉ HN/arXiv/GitHub verified; feed khác chưa verified/tắt', () => {
    assert.deepEqual(cat.filter((e) => e.verified).map((e) => e.id).sort(), ['arxiv', 'github', 'hackernews']);
    for (const e of cat.filter((x) => !['arxiv', 'github', 'hackernews'].includes(x.id))) assert.equal(e.enabled, false, e.id);
    for (const id of ['reddit', 'producthunt']) assert.equal(cat.find((e) => e.id === id).enabled, false);
    assert.ok(cat.every((e) => !e.demo));
  });
});

describe('loadCatalog', () => {
  test('trùng id bị từ chối', () => assert.throws(() => loadCatalog(writeCat([entry(), entry()])), /trùng id/));
  test('URL không phải http(s) bị từ chối', () => {
    assert.throws(() => loadCatalog(writeCat([entry({ url: 'javascript:alert(1)' })])), /http/);
    assert.throws(() => loadCatalog(writeCat([entry({ url: 'file:///etc/passwd' })])), /http/);
  });
  test('tier ngoài 1-3 và trường lạ bị từ chối', () => {
    assert.throws(() => loadCatalog(writeCat([entry({ tier: 4 })])));
    assert.throws(() => loadCatalog(writeCat([entry({ extra: 1 })])));
  });
});

describe('syncCatalog', () => {
  test('thêm mới; không ghi đè chỉnh sửa của người dùng và trạng thái chạy', async () => {
    const repos = await createRepos(tmp());
    assert.deepEqual(await syncCatalog(repos, [entry()]), { added: 1, updated: 0 });
    const cur = repos.sources.get('a');
    await repos.sources.upsert({ ...cur, enabled: true, verified: true, tier: 1, notes: 'của tôi', lastOkAt: '2026-01-01T00:00:00.000Z', failCount: 3 });
    const r = await syncCatalog(repos, [entry({ name: 'A mới', tier: 3, enabled: false, verified: false, notes: 'catalog' })]);
    assert.deepEqual(r, { added: 0, updated: 1 });
    const s = repos.sources.get('a');
    assert.equal(s.name, 'A mới');
    assert.deepEqual([s.enabled, s.verified, s.tier, s.notes, s.lastOkAt, s.failCount], [true, true, 1, 'của tôi', '2026-01-01T00:00:00.000Z', 3]);
    assert.deepEqual(await syncCatalog(repos, [entry({ name: 'A mới' })]), { added: 0, updated: 0 });
  });
});

describe('reliabilityScore', () => {
  test('tier 1 > tier 2 > tier 3; giảm đơn điệu theo failCount; kẹp [0,100]', () => {
    const sc = (tier, failCount, h) => reliabilityScore({ tier, failCount }, h);
    assert.ok(sc(1, 0) > sc(2, 0) && sc(2, 0) > sc(3, 0));
    assert.equal(sc(1, 0), 90);
    let prev = Infinity;
    for (let f = 0; f <= 10; f++) { const v = sc(2, f); assert.ok(v <= prev); prev = v; }
    assert.ok(sc(2, 1) < sc(2, 0));
    assert.equal(sc(3, 100), 10); // trừ tối đa 40
    for (const t of [1, 2, 3]) for (const f of [0, 50]) { const v = sc(t, f, Array(10).fill({ status: 'ok' })); assert.ok(v >= 0 && v <= 100); }
  });
  test('thưởng khi lịch sử khoẻ (>=5 lần), không thưởng khi ít dữ liệu', () => {
    const base = reliabilityScore({ tier: 2, failCount: 0 });
    assert.equal(reliabilityScore({ tier: 2, failCount: 0 }, Array(4).fill({ status: 'ok' })), base);
    assert.ok(reliabilityScore({ tier: 2, failCount: 0 }, Array(6).fill({ status: 'ok' })) > base);
    assert.equal(reliabilityScore({ tier: 2, failCount: 0 }, Array(6).fill({ status: 'error' })), base);
  });
});

describe('buildCollectors', () => {
  test('chỉ enabled && verified && thu thập được', async () => {
    const repos = await createRepos(tmp());
    for (const s of [
      src({ id: 'ok' }), src({ id: 'unverified', verified: false }), src({ id: 'off', enabled: false }),
      src({ id: 'page', type: 'manual-page' }), src({ id: 'reddit', type: 'api' }), src({ id: 'hackernews', type: 'api', url: 'https://hacker-news.firebaseio.com/v0' }),
    ]) await repos.sources.upsert(s);
    assert.deepEqual(buildCollectors(repos, config(), okHttp()).map((c) => c.id).sort(), ['hackernews', 'ok']);
  });
});

describe('verifySource', () => {
  test('thành công: đặt verified, dùng respectRobots, không lưu document', async () => {
    const repos = await createRepos(tmp());
    await repos.sources.upsert(src({ verified: false, enabled: false }));
    const http = okHttp();
    const r = await verifySource(repos, http, 's1', config());
    assert.equal(r.ok, true); assert.ok(r.itemCount >= 1);
    assert.equal(repos.sources.get('s1').verified, true);
    assert.equal(http.calls[0].opts.respectRobots, true);
    assert.equal(repos.documents.list().length, 0);
  });
  test('thất bại (lỗi mạng / 0 item / loại không thu thập được / không tồn tại): không đặt verified', async () => {
    const repos = await createRepos(tmp());
    await repos.sources.upsert(src({ verified: false }));
    await repos.sources.upsert(src({ id: 'pg', type: 'manual-page', verified: false }));
    let r = await verifySource(repos, failHttp(), 's1', config());
    assert.equal(r.ok, false); assert.match(r.error, /boom/);
    r = await verifySource(repos, fakeHttp(() => ({ text: '<rss><channel></channel></rss>', headers: {} })), 's1', config());
    assert.equal(r.ok, false);
    r = await verifySource(repos, okHttp(), 'pg', config()); assert.equal(r.ok, false);
    r = await verifySource(repos, okHttp(), 'nope', config()); assert.equal(r.ok, false);
    assert.equal(repos.sources.get('s1').verified, false);
    assert.equal(repos.sources.get('pg').verified, false);
  });
});

describe('API quản lý nguồn', () => {
  async function boot(http) {
    const repos = await createRepos(tmp());
    const srv = await startServer({ repos, config: config(), knowledgeDir: tmp(), port: 0, http });
    const call = async (method, p, body) => {
      const r = await fetch(srv.url + p, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
      return { status: r.status, json: await r.json() };
    };
    return { repos, srv, call };
  }
  const good = { name: 'Blog', url: 'https://blog.example/feed.xml', type: 'rss', tier: 2 };

  test('POST tạo nguồn thủ công: verified:false enabled:false, tier do người dùng chọn, lưu vào sources.json', async () => {
    const { repos, srv, call } = await boot(okHttp());
    try {
      const r = await call('POST', '/api/sources', good);
      assert.equal(r.status, 201);
      assert.equal(r.json.tier, 2); assert.equal(r.json.verified, false); assert.equal(r.json.enabled, false);
      const saved = JSON.parse(fs.readFileSync(path.join(repos.dataDir, 'sources.json'), 'utf8'));
      assert.equal(saved.find((s) => s.id === r.json.id).tier, 2);
      assert.equal((await call('POST', '/api/sources', good)).status, 409); // trùng URL
    } finally { await srv.close(); }
  });

  test('POST 400: URL không http(s), tier sai, type sai, trường lạ, body hỏng', async () => {
    const { srv, call } = await boot(okHttp());
    try {
      for (const bad of [{ ...good, url: 'ftp://x.example/f' }, { ...good, url: 'javascript:alert(1)' }, { ...good, tier: 4 }, { ...good, type: 'manual-page' }, { ...good, verified: true }, { ...good, enabled: true }, { name: 'x' }]) {
        assert.equal((await call('POST', '/api/sources', bad)).status, 400, JSON.stringify(bad));
      }
      assert.equal((await call('POST', '/api/sources', '{nope')).status, 400);
      assert.equal((await call('POST', '/api/sources', '[]')).status, 400);
    } finally { await srv.close(); }
  });

  test('PATCH: chỉ enabled/tier/notes; bật nguồn chưa verify -> 409; 404; trường lạ -> 400', async () => {
    const { repos, srv, call } = await boot(okHttp());
    try {
      const { json: s } = await call('POST', '/api/sources', good);
      assert.equal((await call('PATCH', `/api/sources/${s.id}`, { enabled: true })).status, 409);
      assert.equal(repos.sources.get(s.id).enabled, false);
      assert.equal((await call('PATCH', `/api/sources/${s.id}`, { verified: true })).status, 400);
      assert.equal((await call('PATCH', `/api/sources/${s.id}`, { url: 'https://x.example' })).status, 400);
      assert.equal((await call('PATCH', `/api/sources/${s.id}`, {})).status, 400);
      assert.equal((await call('PATCH', `/api/sources/${s.id}`, { tier: 0 })).status, 400);
      assert.equal((await call('PATCH', '/api/sources/khong-co', { tier: 1 })).status, 404);
      const ok = await call('PATCH', `/api/sources/${s.id}`, { tier: 1, notes: 'ghi chú' });
      assert.equal(ok.status, 200); assert.equal(ok.json.tier, 1); assert.equal(repos.sources.get(s.id).notes, 'ghi chú');
    } finally { await srv.close(); }
  });

  test('run -> 409 khi chưa bật/verify; verify rồi bật rồi run lưu document; verify lỗi giữ verified:false', async () => {
    const http = okHttp();
    const { repos, srv, call } = await boot(http);
    try {
      const { json: s } = await call('POST', '/api/sources', good);
      assert.equal((await call('POST', `/api/sources/${s.id}/run`)).status, 409);
      assert.equal((await call('POST', '/api/sources/khong-co/run')).status, 404);
      const v = await call('POST', `/api/sources/${s.id}/verify`);
      assert.equal(v.status, 200); assert.equal(v.json.ok, true);
      assert.equal((await call('POST', `/api/sources/${s.id}/run`)).status, 409); // verified nhưng còn tắt
      assert.equal((await call('PATCH', `/api/sources/${s.id}`, { enabled: true })).status, 200);
      const run = await call('POST', `/api/sources/${s.id}/run`);
      assert.equal(run.status, 200); assert.ok(run.json.added >= 1); assert.equal(run.json.error, undefined);
      assert.ok(repos.documents.list().length >= 1);
      assert.ok(repos.sources.get(s.id).lastOkAt);

      const { json: bad } = await call('POST', '/api/sources', { ...good, url: 'https://bad.example/feed' });
      http.get = async () => { throw new Error('boom'); };
      const vf = await call('POST', `/api/sources/${bad.id}/verify`);
      assert.equal(vf.json.ok, false);
      assert.equal(repos.sources.get(bad.id).verified, false);
    } finally { await srv.close(); }
  });

  test('GET /api/sources có reliability và collectible', async () => {
    const { srv, call } = await boot(okHttp());
    try {
      await call('POST', '/api/sources', good);
      const { json } = await call('GET', '/api/sources');
      assert.equal(typeof json[0].reliability, 'number'); assert.equal(json[0].collectible, true);
    } finally { await srv.close(); }
  });
});

describe('sync khi URL đổi', () => {
  test('URL đổi => verified/enabled về false; 3 API cố định giữ verified', async () => {
    const repos = await createRepos(tmp());
    await syncCatalog(repos, [entry(), entry({ id: 'hackernews', type: 'api', url: 'https://hacker-news.firebaseio.com/v0' })]);
    for (const id of ['a', 'hackernews']) await repos.sources.upsert({ ...repos.sources.get(id), enabled: true, verified: true });
    await syncCatalog(repos, [entry({ url: 'https://a.example/new-feed' }), entry({ id: 'hackernews', type: 'api', url: 'https://hn.example/v1' })]);
    assert.deepEqual([repos.sources.get('a').verified, repos.sources.get('a').enabled, repos.sources.get('a').url], [false, false, 'https://a.example/new-feed']);
    assert.deepEqual([repos.sources.get('hackernews').verified, repos.sources.get('hackernews').enabled], [true, true]);
  });
  test('đổi name không làm mất verified', async () => {
    const repos = await createRepos(tmp());
    await syncCatalog(repos, [entry()]);
    await repos.sources.upsert({ ...repos.sources.get('a'), enabled: true, verified: true });
    await syncCatalog(repos, [entry({ name: 'Tên khác' })]);
    assert.equal(repos.sources.get('a').verified, true);
  });
});

describe('addSource', () => {
  test('khử trùng URL theo dạng chuẩn hoá; từ chối địa chỉ nội bộ', async () => {
    const repos = await createRepos(tmp());
    const base = { name: 'B', type: 'rss', tier: 2 };
    await addSource(repos, { ...base, url: 'https://Blog.Example/feed/' });
    for (const u of ['https://blog.example/feed', 'https://www.blog.example/feed#x', 'http://BLOG.example/feed/']) {
      await assert.rejects(addSource(repos, { ...base, url: u }), (e) => e.status === 409, u);
    }
    for (const u of ['http://169.254.169.254/latest', 'http://127.0.0.1/f', 'http://localhost/f', 'http://[::1]/f', 'http://2130706433/f', 'http://x.internal/f']) {
      await assert.rejects(addSource(repos, { ...base, url: u }), (e) => e.status === 400 && /địa chỉ nội bộ không được phép/.test(e.message), u);
    }
  });
});

describe('verifySource không đè PATCH đồng thời', () => {
  test('giữ thay đổi enabled/tier xảy ra trong lúc tải', async () => {
    const repos = await createRepos(tmp());
    await repos.sources.upsert(src({ verified: false, enabled: false }));
    const http = fakeHttp(async () => { await repos.sources.upsert({ ...repos.sources.get('s1'), tier: 1, notes: 'đổi giữa chừng' }); return { text: RSS, headers: {} }; });
    assert.equal((await verifySource(repos, http, 's1', config())).ok, true);
    const s = repos.sources.get('s1');
    assert.deepEqual([s.tier, s.notes, s.verified], [1, 'đổi giữa chừng', true]);
  });
});

describe('CSRF / Content-Type', () => {
  async function withServer(fn) {
    const repos = await createRepos(tmp());
    const srv = await startServer({ repos, config: config(), knowledgeDir: tmp(), port: 0, http: okHttp() });
    try { await fn(srv, repos); } finally { await srv.close(); }
  }
  const good = { name: 'Blog', url: 'https://csrf.example/feed.xml', type: 'rss', tier: 2 };
  const post = (srv, headers, body = JSON.stringify(good)) => fetch(`${srv.url}/api/sources`, { method: 'POST', headers, body });

  test('text/plain hoặc thiếu Content-Type -> 415, không tạo nguồn', async () => withServer(async (srv, repos) => {
    assert.equal((await post(srv, { 'content-type': 'text/plain' })).status, 415);
    assert.equal((await post(srv, { 'content-type': 'application/x-www-form-urlencoded' }, 'a=b')).status, 415);
    assert.equal((await fetch(`${srv.url}/api/sources`, { method: 'POST', body: new Uint8Array() })).status, 415);
    assert.equal(repos.sources.list().length, 0);
  }));
  test('Origin lạ -> 403; Sec-Fetch-Site cross-site -> 403; không tạo nguồn', async () => withServer(async (srv, repos) => {
    const j = { 'content-type': 'application/json' };
    assert.equal((await post(srv, { ...j, origin: 'https://evil.example' })).status, 403);
    assert.equal((await post(srv, { ...j, origin: 'null' })).status, 403);
    assert.equal((await post(srv, { ...j, origin: `http://127.0.0.1:${new URL(srv.url).port + 1}` })).status, 403);
    assert.equal((await post(srv, { ...j, 'sec-fetch-site': 'cross-site' })).status, 403);
    assert.equal((await post(srv, { ...j, 'sec-fetch-site': 'same-site' })).status, 403);
    assert.equal(repos.sources.list().length, 0);
  }));
  test('Origin cùng host:port, Sec-Fetch-Site same-origin/none, không Origin -> cho phép', async () => withServer(async (srv) => {
    const j = { 'content-type': 'application/json; charset=utf-8' };
    const port = new URL(srv.url).port;
    assert.equal((await post(srv, { ...j, origin: `http://127.0.0.1:${port}` }, JSON.stringify({ ...good, url: 'https://a1.example/f' }))).status, 201);
    assert.equal((await post(srv, { ...j, origin: `http://localhost:${port}`, 'sec-fetch-site': 'same-origin' }, JSON.stringify({ ...good, url: 'https://a2.example/f' }))).status, 201);
    assert.equal((await post(srv, { ...j, 'sec-fetch-site': 'none' }, JSON.stringify({ ...good, url: 'https://a3.example/f' }))).status, 201);
    assert.equal((await post(srv, j, JSON.stringify({ ...good, url: 'https://a4.example/f' }))).status, 201);
  }));
  test('POST /api/sources với URL nội bộ -> 400', async () => withServer(async (srv) => {
    const r = await post(srv, { 'content-type': 'application/json' }, JSON.stringify({ ...good, url: 'http://169.254.169.254/' }));
    assert.equal(r.status, 400); assert.match((await r.json()).error, /địa chỉ nội bộ/);
  }));
});

describe('API bổ sung', () => {
  test('PATCH tier 4 -> 400; run trên nguồn không thu thập được -> 409', async () => {
    const repos = await createRepos(tmp());
    await repos.sources.upsert(src({ id: 'pg', type: 'manual-page', enabled: true, verified: true }));
    const srv = await startServer({ repos, config: config(), knowledgeDir: tmp(), port: 0, http: okHttp() });
    try {
      const j = { 'content-type': 'application/json' };
      assert.equal((await fetch(`${srv.url}/api/sources/pg`, { method: 'PATCH', headers: j, body: '{"tier":4}' })).status, 400);
      assert.equal((await fetch(`${srv.url}/api/sources/pg/run`, { method: 'POST', headers: j, body: '{}' })).status, 409);
    } finally { await srv.close(); }
  });
});

describe('logic lỗi màn Nguồn (source-actions)', () => {
  test('lỗi của action vẫn còn sau reload (state được vẽ lại)', async () => {
    const st = createErrorState(); let rendered = null;
    const ok = await performAction(st, async () => 'Xác minh thất bại: boom', async () => { rendered = st.get(); });
    assert.equal(ok, false); assert.equal(rendered, 'Xác minh thất bại: boom');
  });
  test('action ném lỗi -> hiện lỗi, không reject; reload lỗi -> không reject, lỗi được ghi', async () => {
    const st = createErrorState();
    assert.equal(await performAction(st, async () => { throw new Error('HTTP 409'); }, async () => {}), false);
    assert.equal(st.get(), 'HTTP 409');
    assert.equal(await performAction(st, async () => null, async () => { throw new Error('mạng'); }), false);
    assert.match(st.get(), /Không tải lại được: mạng/);
  });
  test('thành công xoá lỗi cũ', async () => {
    const st = createErrorState(); st.set('cũ');
    assert.equal(await performAction(st, async () => null, async () => {}), true);
    assert.equal(st.get(), '');
  });
});

describe('CLI (cô lập bằng TRENDMIND_DATA_DIR, không dùng mạng)', () => {
  const CLI = fileURLToPath(new URL('../cli.mjs', import.meta.url));
  const cli = (dir, ...args) => spawnSync(process.execPath, [CLI, ...args], { env: { ...process.env, TRENDMIND_DATA_DIR: dir }, encoding: 'utf8' });
  test('source add URL xấu/nội bộ -> exit 1; URL tốt -> exit 0; trùng -> exit 1', () => {
    const dir = tmp();
    for (const u of ['not a url', 'ftp://x.example/f', 'http://169.254.169.254/x']) {
      const r = cli(dir, 'source', 'add', u, '--name', 'X', '--tier', '2', '--type', 'rss');
      assert.equal(r.status, 1, u); assert.match(r.stderr, /Lỗi/);
    }
    assert.equal(cli(dir, 'source', 'add', 'https://cli.example/feed', '--name', 'X', '--tier', '2', '--type', 'rss').status, 0);
    assert.equal(cli(dir, 'source', 'add', 'https://cli.example/feed', '--name', 'X', '--tier', '2', '--type', 'rss').status, 1);
    assert.equal(cli(dir, 'source', 'add', 'https://cli2.example/feed', '--tier', '9').status, 1);
  });
  test('source verify thất bại (không tồn tại / không thu thập được) -> exit 1', () => {
    const dir = tmp();
    let r = cli(dir, 'source', 'verify', 'khong-ton-tai'); assert.equal(r.status, 1); assert.match(r.stdout, /THẤT BẠI/);
    r = cli(dir, 'source', 'verify', 'page-anthropic-news'); assert.equal(r.status, 1); assert.match(r.stdout, /không thu thập được/);
    assert.equal(cli(dir, 'source', 'verify').status, 1);
  });
  test('source sync in số mới/cập nhật; lần hai = 0 mới', () => {
    const dir = tmp();
    const n = loadCatalog().length;
    assert.match(cli(dir, 'source', 'sync').stdout, new RegExp(`\\+${n} mới, 0 cập nhật`));
    assert.match(cli(dir, 'source', 'sync').stdout, /\+0 mới, 0 cập nhật/);
  });
});
