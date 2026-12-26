import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isPrivateHost } from '../src/util/net.mjs';
import { createHttp } from '../src/util/http.mjs';

const PRIVATE = [
  'localhost', 'LOCALHOST', 'foo.localhost', 'printer.local', 'db.internal', '0.0.0.0', '127.0.0.1', '127.255.255.254', '10.1.2.3',
  '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '[::1]', '[::]', '[fc00::1]', '[fd12:3456::1]', '[fe80::1]', '[febf::1]',
  '[::ffff:127.0.0.1]', '[::ffff:7f00:1]', '[::ffff:a9fe:a9fe]', '[::ffff:10.0.0.1]', '2130706433', '0x7f000001', '0x7f.1', '0177.0.0.1', '127.1', '017700000001', 'localhost.',
];
const PUBLIC = ['example.com', 'www.example.org', '8.8.8.8', '172.15.0.1', '172.32.0.1', '192.169.0.1', '169.253.0.1', '11.0.0.1', '[2606:4700::1111]', '[::ffff:8.8.8.8]', 'localhost.example.com', 'notlocal.com'];

test('isPrivateHost: mọi lớp địa chỉ nội bộ và dạng mã hoá', () => {
  for (const h of PRIVATE) assert.equal(isPrivateHost(new URL(`http://${h}/`).hostname), true, h);
  for (const h of PRIVATE) assert.equal(isPrivateHost(h), true, `raw ${h}`);
});
test('isPrivateHost: địa chỉ công khai được cho qua', () => {
  for (const h of PUBLIC) assert.equal(isPrivateHost(h), false, h);
});

function fakeFetch(map, seen = []) {
  return async (url) => {
    seen.push(url);
    const r = map[url];
    if (!r) throw new Error(`fetch không mong đợi: ${url}`);
    return new Response(r.body ?? '', { status: r.status ?? 200, headers: r.headers ?? {} });
  };
}

test('createHttp từ chối URL nội bộ ngay từ đầu, không gọi fetch', async () => {
  const seen = [];
  const http = createHttp({ fetchImpl: fakeFetch({}, seen), maxRetries: 0 });
  for (const u of ['http://127.0.0.1/x', 'http://localhost:8080/', 'http://169.254.169.254/latest/meta-data/', 'http://[::1]/', 'http://2130706433/', 'http://0x7f.1/']) {
    await assert.rejects(http.get(u), /địa chỉ nội bộ không được phép/, u);
  }
  assert.equal(seen.length, 0);
});

test('redirect từ host công khai sang địa chỉ nội bộ bị chặn (lỗi đã che query)', async () => {
  for (const target of ['http://169.254.169.254/latest/meta-data?token=secret', 'http://127.0.0.1:9/', 'http://[::ffff:7f00:1]/']) {
    const seen = [];
    const http = createHttp({ fetchImpl: fakeFetch({ 'https://example.com/feed': { status: 302, headers: { location: target } } }, seen), maxRetries: 0 });
    await assert.rejects(http.get('https://example.com/feed'), (e) => /địa chỉ nội bộ/.test(e.message) && !/secret/.test(e.message));
    assert.deepEqual(seen, ['https://example.com/feed']); // không bao giờ gọi tới đích nội bộ
  }
});

test('allowPrivate:true cho phép (dùng cho test cục bộ)', async () => {
  const http = createHttp({ allowPrivate: true, fetchImpl: fakeFetch({ 'http://127.0.0.1/x': { body: 'ok' } }), maxRetries: 0 });
  assert.equal((await http.get('http://127.0.0.1/x')).text, 'ok');
});
