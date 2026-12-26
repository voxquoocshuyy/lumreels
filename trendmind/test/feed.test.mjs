import { test } from 'node:test';
import { bestMs, eventually } from './helpers/timing.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFeed, createFeedCollector } from '../src/collectors/feed.mjs';

const FX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const read = (n) => fs.readFileSync(path.join(FX, n), 'utf8');

test('RSS fixture: bỏ item không có URL http(s), giữ phần còn lại', () => {
  const items = parseFeed(read('rss.xml'));
  assert.equal(items.length, 6); // 8 item - ftp - không url
  assert.deepEqual(items.map((i) => i.title).includes('Non-http link skipped'), false);
  assert.equal(items.some((i) => i.title === 'No url at all'), false);
});

test('RSS: CDATA, entity (tên + số), strip HTML excerpt', () => {
  const [one, two] = parseFeed(read('rss.xml'));
  assert.equal(one.title, 'CDATA Title & bold');
  assert.equal(one.excerpt, 'Hello world from CDATA.');
  assert.equal(one.author, 'Ada Fixture');
  assert.equal(one.publisher, 'Fixture Tech News');
  assert.equal(one.url, 'https://www.fixture.example/posts/one?utm_source=rss&utm_medium=feed');
  assert.equal(one.publishedAt, '2026-12-11T08:30:00.000Z');
  assert.equal(two.title, 'Entities & more – café <3');
  assert.equal(two.excerpt, 'Escaped & html body');
  assert.equal(two.publishedAt, '2026-12-10T03:00:00.000Z');
});

test('Review Focus 1: thiếu/rác pubDate -> publishedAt null, không điền giờ hiện tại', () => {
  const items = parseFeed(read('rss.xml'));
  const by = Object.fromEntries(items.map((i) => [i.title, i]));
  assert.equal(by['No pubDate here'].publishedAt, null);
  assert.equal(by['Junk pubDate'].publishedAt, null);
  assert.equal(by['No pubDate here'].updatedAt, null);
  assert.equal(by['Guid permalink fallback'].url, 'https://fixture.example/posts/guid');
  assert.equal(by['Guid permalink fallback'].publishedAt, '2026-12-09T01:02:03.000Z'); // dc:date
});

test('Atom fixture: rel=alternate, published/updated, author, content fallback', () => {
  const items = parseFeed(read('atom.xml'));
  assert.equal(items.length, 4); // bỏ javascript:
  const [one, two, three, four] = items;
  assert.equal(one.url, 'https://atom.fixture.example/a/one?utm_source=x');
  assert.equal(one.title, 'Atom & entry one');
  assert.equal(one.publishedAt, '2026-12-10T12:00:00.000Z');
  assert.equal(one.updatedAt, '2026-12-11T00:00:00.000Z');
  assert.equal(one.author, 'Grace Fixture');
  assert.equal(one.excerpt, 'Atom summary text');
  assert.equal(one.publisher, 'Fixture Atom Blog');
  assert.equal(two.url, 'https://atom.fixture.example/a/two');
  assert.equal(two.publishedAt, null); assert.equal(two.excerpt, 'Content only');
  assert.equal(three.publishedAt, null);
  // chỉ có <updated>: publishedAt null, updatedAt = updated
  assert.equal(four.publishedAt, null); assert.equal(four.updatedAt, '2026-12-08T05:00:00.000Z');
});

test('excerpt cắt tối đa 500 ký tự', () => {
  const xml = `<rss><channel><item><title>t</title><link>https://x.example/a</link><description>${'a'.repeat(900)}</description></item></channel></rss>`;
  assert.equal(parseFeed(xml)[0].excerpt.length, 500);
});

test('DOCTYPE/entity tuỳ chỉnh không bị mở rộng (billion laughs, XXE)', () => {
  const xml = `<?xml version="1.0"?><!DOCTYPE rss [<!ENTITY a "AAAAAAAAAA"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;"><!ENTITY x SYSTEM "file:///etc/passwd">]>
<rss><channel><item><title>&b; &x; ok</title><link>https://x.example/a</link></item></channel></rss>`;
  const [it] = parseFeed(xml);
  assert.ok(it.title.length < 50);
  assert.ok(!it.title.includes('AAAA'));
  assert.ok(!it.title.includes('root:'));
});

test('input không phải feed -> mảng rỗng; không throw', () => {
  assert.deepEqual(parseFeed('<html><body>hi</body></html>'), []);
  assert.deepEqual(parseFeed(''), []);
});

test('createFeedCollector: id/kind, lấy qua http và tôn trọng robots', async () => {
  const calls = [];
  const http = { get: async (url, o) => { calls.push({ url, o }); return { status: 200, text: read('atom.xml'), headers: {}, notModified: false }; } };
  const c = createFeedCollector({ id: 'feed-x', url: 'https://atom.fixture.example/feed.xml' });
  assert.equal(c.id, 'feed-x'); assert.equal(c.kind, 'feed');
  const out = []; for await (const it of c.fetch({ http })) out.push(it);
  assert.equal(out.length, 4);
  assert.equal(calls[0].o.respectRobots, true);
  const nm = { get: async () => ({ status: 304, text: '', headers: {}, notModified: true }) };
  const none = []; for await (const it of c.fetch({ http: nm })) none.push(it);
  assert.deepEqual(none, []);
});

// --- đầu vào thù địch: parser phải tuyến tính, không throw ---
// Đơn vị gây bậc hai trong phiên bản cũ phải chạy ở N>=100k trong item/entry ĐÓNG, trần tuyệt đối chặt (code mới ~10ms, code cũ nhiều giây).
const QUAD_UNITS = ['<link ', '<link href="x" rel="y" ', '<title ', '<a ', '<!doctype>', '<!doctype x>', '<!DOCTYPE x ['];
const OTHER_UNITS = ['<item>', '<!--', '<title>', '<![CDATA[', '<link>', '<?'];
const wrappers = {
  bare: (u, n) => u.repeat(n),
  rssClosedItem: (u, n) => `<rss><channel><title>T</title><item><title>x</title><link>https://x.example/a</link>${u.repeat(n)}></item></channel></rss>`,
  atomClosedEntry: (u, n) => `<feed><entry><title>x</title>${u.repeat(n)}></entry></feed>`,
  rssDescription: (u, n) => `<rss><channel><item><title>x</title><link>https://x.example/a</link><description>${u.repeat(n)}</description></item></channel></rss>`,
};
const best = (xml) => bestMs(() => parseFeed(xml), 5);
for (const [units, N] of [[QUAD_UNITS, 100_000], [OTHER_UNITS, 50_000]]) {
  for (const unit of units) for (const [wname, wrap] of Object.entries(wrappers)) {
    test(`hostile ${unit} x${N / 1000}k [${wname}]: tuyến tính, không throw`, () => {
      assert.doesNotThrow(() => parseFeed(wrap(unit, N)));
      // Đo lại tối đa 3 đợt (mỗi đợt lấy min của 5 lần): nhiễu tranh CPU qua đi, còn thuật toán bậc hai thì đợt nào cũng hỏng.
      const r = eventually(() => {
        const t1 = best(wrap(unit, N)); const t2 = best(wrap(unit, 2 * N));
        const ok = t2 < 1500 && t2 < 3 * t1 + 25;
        return { ok, msg: `không tuyến tính/quá chậm: N=${Math.round(t1)}ms 2N=${Math.round(t2)}ms (trần 1500ms, tỉ lệ < 3x+25ms)` };
      });
      assert.ok(r.ok, r.msg);
    });
  }
}

test('thẻ mở dài hợp lệ (URL 5KB, title= dài trước href) vẫn parse đúng', () => {
  const longUrl = `https://atom.fixture.example/a/${'p'.repeat(5000)}`;
  const xml = `<feed><entry><title>Long</title><link rel="alternate" href="${longUrl}"/></entry></feed>`;
  const items = parseFeed(xml);
  assert.equal(items.length, 1); assert.equal(items[0].url, longUrl);
  const xml2 = `<feed><entry><title>Long2</title><link title="${'t'.repeat(5000)}" rel="alternate" href="https://x.example/z"/></entry></feed>`;
  assert.equal(parseFeed(xml2)[0].url, 'https://x.example/z');
});

test('giới hạn 500 item/feed, cảnh báo phần còn lại', () => {
  const items = Array.from({ length: 800 }, (_, i) => `<item><title>t${i}</title><link>https://x.example/${i}</link></item>`).join('');
  const lines = []; const orig = process.stderr.write; process.stderr.write = (c) => { lines.push(String(c)); return true; };
  let out;
  try { out = parseFeed(`<rss><channel>${items}</channel></rss>`); } finally { process.stderr.write = orig; }
  assert.equal(out.length, 500);
  assert.ok(lines.some((l) => l.includes('"level":"warn"')));
});

test('hồi quy: feed thường vẫn parse đúng sau khi viết lại tuyến tính (CDATA lẫn entity, tag viết hoa)', () => {
  const xml = '<RSS><Channel><Title>Ch</Title><ITEM><TITLE>A &amp; B</TITLE><LINK>https://x.example/a</LINK><PubDate>Mon, 02 Jan 2006 15:04:05 +0700</PubDate><Description><![CDATA[<p>x &amp; y</p>]]></Description></ITEM></Channel></RSS>';
  assert.deepEqual(parseFeed(xml), [{ url: 'https://x.example/a', title: 'A & B', publishedAt: '2006-01-02T08:04:05.000Z', updatedAt: null, publisher: 'Ch', excerpt: 'x & y' }]);
});

test('ngày rác kiểu "12"/"Item 5" trong feed -> publishedAt null', () => {
  const mk = (d) => `<rss><channel><item><title>t</title><link>https://x.example/a</link><pubDate>${d}</pubDate></item></channel></rss>`;
  for (const d of ['12', 'Item 5', 'abc 2020', '5']) assert.equal(parseFeed(mk(d))[0].publishedAt, null, d);
});
