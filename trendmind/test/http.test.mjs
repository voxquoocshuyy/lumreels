import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHttp, HttpError, RobotsDisallowed } from '../src/util/http.mjs';

const res = (body, init = {}) => new Response(body, init);
function mk(handler, extra = {}) {
  const calls = []; const sleeps = [];
  const fetchImpl = async (url, opts) => { calls.push({ url: String(url), opts }); return handler(String(url), opts, calls.length); };
  const http = createHttp({ fetchImpl, sleep: async (ms) => { sleeps.push(ms); }, now: () => 1_000_000, random: () => 0.5, ...extra });
  return { http, calls, sleeps };
}

test('429 + Retry-After: 2 -> sleep ~2000 rồi thành công', async () => {
  const { http, sleeps } = mk((u, o, n) => (n === 1 ? res('', { status: 429, headers: { 'retry-after': '2' } }) : res('ok')));
  const r = await http.get('https://a.example/x');
  assert.equal(r.text, 'ok'); assert.equal(r.status, 200); assert.equal(r.notModified, false);
  assert.deepEqual(sleeps, [2000]);
});

test('Retry-After dạng HTTP-date và bị chặn trần 60s', async () => {
  const date = new Date(1_000_000 + 5000).toUTCString(); // now() cố định
  const a = mk((u, o, n) => (n === 1 ? res('', { status: 503, headers: { 'retry-after': date } }) : res('ok')));
  await a.http.get('https://a.example/x');
  assert.ok(a.sleeps[0] >= 3000 && a.sleeps[0] <= 5000, String(a.sleeps[0])); // HTTP-date làm tròn giây
  const b = mk((u, o, n) => (n === 1 ? res('', { status: 429, headers: { 'retry-after': '9999' } }) : res('ok')));
  await b.http.get('https://a.example/x');
  assert.deepEqual(b.sleeps, [60000]);
});

test('500 liên tiếp hết retry -> HttpError; backoff mũ có trần', async () => {
  const { http, calls, sleeps } = mk(() => res('boom', { status: 500 }), { maxRetries: 3 });
  await assert.rejects(http.get('https://a.example/x'), (e) => e instanceof HttpError && e.status === 500 && e.url === 'https://a.example/x');
  assert.equal(calls.length, 4);
  assert.deepEqual(sleeps, [375, 750, 1500]); // base 500 * 2^n * (0.5+random*0.5) với random=0.5
});

test('4xx khác 429 không retry', async () => {
  const { http, calls, sleeps } = mk(() => res('nope', { status: 404 }));
  await assert.rejects(http.get('https://a.example/x'), (e) => e instanceof HttpError && e.status === 404);
  assert.equal(calls.length, 1); assert.equal(sleeps.length, 0);
});

test('lỗi mạng được retry rồi thành công; hết retry -> HttpError status 0', async () => {
  const a = mk((u, o, n) => { if (n < 3) throw new TypeError('fetch failed'); return res('ok'); });
  assert.equal((await a.http.get('https://a.example/x')).text, 'ok');
  assert.equal(a.calls.length, 3);
  const b = mk(() => { throw new TypeError('fetch failed'); }, { maxRetries: 1 });
  await assert.rejects(b.http.get('https://a.example/x'), (e) => e instanceof HttpError && e.status === 0);
  assert.equal(b.calls.length, 2);
});

test('etag -> If-None-Match; 304 -> notModified', async () => {
  const { http, calls } = mk(() => res(null, { status: 304 }));
  const r = await http.get('https://a.example/x', { etag: '"abc"' });
  assert.equal(r.notModified, true); assert.equal(r.status, 304);
  assert.equal(calls[0].opts.headers['If-None-Match'], '"abc"');
});

test('User-Agent mặc định, header tuỳ chọn, signal timeout', async () => {
  const { http, calls } = mk(() => res('ok'));
  await http.get('https://a.example/x', { headers: { Accept: 'application/xml' } });
  assert.equal(calls[0].opts.headers['User-Agent'], 'trendmind/0.1 (+local research tool)');
  assert.equal(calls[0].opts.headers.Accept, 'application/xml');
  assert.ok(calls[0].opts.signal instanceof AbortSignal);
});

test('không chấp nhận scheme không phải http(s) (URL gốc và redirect)', async () => {
  const { http, calls } = mk((u) => (u.includes('start') ? res('', { status: 302, headers: { location: 'file:///etc/passwd' } }) : res('ok')));
  await assert.rejects(http.get('ftp://a.example/x'), /scheme/i);
  await assert.rejects(http.get('https://a.example/start'), /scheme/i);
  assert.equal(calls.length, 1);
});

test('theo redirect http(s) tối đa giới hạn', async () => {
  const a = mk((u) => (u.endsWith('/a') ? res('', { status: 301, headers: { location: '/b' } }) : res('final')));
  assert.equal((await a.http.get('https://a.example/a')).text, 'final');
  assert.equal(a.calls[1].url, 'https://a.example/b');
  const loop = mk(() => res('', { status: 302, headers: { location: '/loop' } }));
  await assert.rejects(loop.http.get('https://a.example/loop'), HttpError);
});

test('giới hạn kích thước phản hồi', async () => {
  const { http } = mk(() => res('x'.repeat(2000)), { maxBytes: 1000 });
  await assert.rejects(http.get('https://a.example/big'), /quá lớn|too large/i);
});

const ROBOTS = 'User-agent: *\nDisallow: /private\nAllow: /private/ok\nDisallow: /*.pdf$\n\nUser-agent: trendmind\nDisallow: /tm-only\n';
test('robots: Disallow -> RobotsDisallowed, không gọi URL đích; cache theo host', async () => {
  const { http, calls } = mk((u) => (u.endsWith('/robots.txt') ? res(ROBOTS) : res('ok')));
  // nhóm 'trendmind' ưu tiên hơn '*'
  await assert.rejects(http.get('https://a.example/tm-only/x', { respectRobots: true }), RobotsDisallowed);
  assert.deepEqual(calls.map((c) => c.url), ['https://a.example/robots.txt']);
  assert.equal((await http.get('https://a.example/private/x', { respectRobots: true })).text, 'ok'); // nhóm '*' bị bỏ qua vì có nhóm trendmind
  assert.equal(calls.filter((c) => c.url.endsWith('/robots.txt')).length, 1);
});

test('robots: nhóm *, longest-match, wildcard và $', async () => {
  const star = 'User-agent: *\nDisallow: /private\nAllow: /private/ok\nDisallow: /*.pdf$\n';
  const { http, calls } = mk((u) => (u.endsWith('/robots.txt') ? res(star) : res('ok')));
  await assert.rejects(http.get('https://b.example/private', { respectRobots: true }), RobotsDisallowed);
  await assert.rejects(http.get('https://b.example/private/nope', { respectRobots: true }), RobotsDisallowed);
  await assert.rejects(http.get('https://b.example/docs/a.pdf', { respectRobots: true }), RobotsDisallowed);
  assert.equal((await http.get('https://b.example/private/ok', { respectRobots: true })).text, 'ok');
  assert.equal((await http.get('https://b.example/docs/a.pdf?x=1', { respectRobots: true })).text, 'ok');
  assert.equal((await http.get('https://b.example/public', { respectRobots: true })).text, 'ok');
  assert.equal(calls.filter((c) => c.url.endsWith('/robots.txt')).length, 1);
});

test('robots: 404 => cho phép; 5xx/mạng => cho phép + cảnh báo', async () => {
  const a = mk((u) => (u.endsWith('/robots.txt') ? res('', { status: 404 }) : res('ok')));
  assert.equal((await a.http.get('https://c.example/x', { respectRobots: true })).text, 'ok');
  const lines = []; const orig = process.stderr.write; process.stderr.write = (c) => { lines.push(String(c)); return true; };
  try {
    const b = mk((u) => (u.endsWith('/robots.txt') ? res('', { status: 503 }) : res('ok')));
    assert.equal((await b.http.get('https://d.example/x', { respectRobots: true })).text, 'ok');
  } finally { process.stderr.write = orig; }
  assert.ok(lines.some((l) => l.includes('"level":"warn"') && l.includes('robots')));
});

test('robots: User-agent rỗng / token ngắn như "mind" không chọn nhóm; chỉ "*" hoặc đúng "trendmind"', async () => {
  const txt = 'User-agent: mind\nDisallow: /\n\nUser-agent: *\nDisallow: /blocked\n';
  const { http } = mk((u) => (u.endsWith('/robots.txt') ? res(txt) : res('ok')));
  assert.equal((await http.get('https://e.example/open', { respectRobots: true })).text, 'ok');
  await assert.rejects(http.get('https://e.example/blocked', { respectRobots: true }), RobotsDisallowed);
});

test('lỗi không chứa query/userinfo của URL', async () => {
  const { http } = mk(() => res('x', { status: 500 }), { maxRetries: 0 });
  const u = 'https://bob:pw@a.example/p?token=SECRET123#f';
  await assert.rejects(http.get(u), (e) => !e.message.includes('SECRET123') && !e.message.includes('pw') && !e.url.includes('SECRET123'));
  await assert.rejects(http.get('ftp://a.example/p?token=SECRET123'), (e) => !e.message.includes('SECRET123') && !e.url.includes('SECRET123'));
  const d = mk((x) => res('ok'));
  const rob = 'User-agent: *\nDisallow: /\n';
  const r = mk((x) => (x.endsWith('/robots.txt') ? res(rob) : res('ok')));
  await assert.rejects(r.http.get('https://a.example/p?token=SECRET123', { respectRobots: true }), (e) => e instanceof RobotsDisallowed && !e.message.includes('SECRET123'));
});

test('get(url,{retries:0}) ghi đè maxRetries cho một lần gọi', async () => {
  const { http, calls, sleeps } = mk(() => res('boom', { status: 503 }), { maxRetries: 3 });
  await assert.rejects(http.get('https://a.example/x', { retries: 0 }), (e) => e instanceof HttpError && e.status === 503);
  assert.equal(calls.length, 1); assert.equal(sleeps.length, 0);
});

test('HttpError mang headers an toàn: chỉ retry-after/x-ratelimit-*, chữ thường, cắt 100 ký tự', async () => {
  const { http } = mk(() => res('no', { status: 403, headers: { 'X-RateLimit-Remaining': '0', 'x-ratelimit-reset': '9'.repeat(300), 'set-cookie': 'a=b', 'x-other': '1', 'retry-after': '7' } }));
  await assert.rejects(http.get('https://a.example/x'), (e) => {
    assert.deepEqual(Object.keys(e.headers).sort(), ['retry-after', 'x-ratelimit-remaining', 'x-ratelimit-reset']);
    assert.equal(e.headers['x-ratelimit-remaining'], '0');
    assert.equal(e.headers['x-ratelimit-reset'].length, 100);
    return true;
  });
});

test('redirect khác origin bỏ Authorization/Cookie; cùng origin giữ', async () => {
  const { http, calls } = mk((u) => {
    if (u === 'https://a.example/start') return res('', { status: 302, headers: { location: 'https://b.example/next' } });
    if (u === 'https://a.example/same') return res('', { status: 302, headers: { location: '/landed' } });
    return res('ok');
  });
  await http.get('https://a.example/start', { headers: { Authorization: 'Bearer SECRET', Cookie: 'k=v', Accept: 'x' } });
  assert.equal(calls[0].opts.headers.Authorization, 'Bearer SECRET');
  assert.equal(calls[1].url, 'https://b.example/next');
  assert.equal('Authorization' in calls[1].opts.headers, false);
  assert.equal('Cookie' in calls[1].opts.headers, false);
  assert.equal(calls[1].opts.headers.Accept, 'x');
  await http.get('https://a.example/same', { headers: { Authorization: 'Bearer SECRET' } });
  assert.equal(calls[3].url, 'https://a.example/landed');
  assert.equal(calls[3].opts.headers.Authorization, 'Bearer SECRET');
});

test('retries không hợp lệ -> TypeError', async () => {
  const { http, calls } = mk(() => res('ok'));
  for (const bad of [-1, 1.5, '0', NaN]) await assert.rejects(http.get('https://a.example/x', { retries: bad }), TypeError);
  assert.equal(calls.length, 0);
});

test('C5: robots 401/403 => cấm hết; 5xx tạm thời KHÔNG bị cache suốt đời tiến trình và lộ warnings', async () => {
  const f = mk((u) => (u.endsWith('/robots.txt') ? res('', { status: 403 }) : res('ok')));
  await assert.rejects(f.http.get('https://f.example/x', { respectRobots: true }), (e) => e.name === 'RobotsDisallowed');
  assert.equal(f.calls.filter((c) => !c.url.endsWith('/robots.txt')).length, 0);
  let robotsStatus = 503;
  const g = mk((u) => (u.endsWith('/robots.txt') ? (robotsStatus === 503 ? res('', { status: 503 }) : res('User-agent: *\nDisallow: /x\n')) : res('ok')));
  const lines = []; const orig = process.stderr.write; process.stderr.write = (c) => { lines.push(String(c)); return true; };
  let first;
  try { first = await g.http.get('https://g.example/x', { respectRobots: true }); } finally { process.stderr.write = orig; }
  assert.equal(first.text, 'ok'); assert.match(first.warnings[0], /robots\.txt.*g\.example/);
  robotsStatus = 200; // robots hồi phục: lần sau phải đọc lại và chặn
  await assert.rejects(g.http.get('https://g.example/x', { respectRobots: true }), (e) => e.name === 'RobotsDisallowed');
});

test('C5: Location không hợp lệ -> HttpError rõ ràng (không retry như lỗi mạng)', async () => {
  const h = mk(() => res('', { status: 302, headers: { location: 'http://[bad' } }));
  await assert.rejects(h.http.get('https://h.example/x'), (e) => e.name === 'HttpError' && /Location/.test(e.message));
  assert.equal(h.calls.length, 1);
});
