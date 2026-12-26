import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canonicalUrl } from '../src/util/url.mjs';
import { contentHash, parseDate } from '../src/util/dates.mjs';
import { log } from '../src/util/log.mjs';

test('canonicalUrl chuẩn hoá đầy đủ', () => {
  assert.equal(
    canonicalUrl('HTTP://www.Example.com/a/?utm_source=x&b=2#frag'),
    canonicalUrl('https://example.com/a?b=2'),
  );
  assert.equal(canonicalUrl('HTTP://www.Example.com/a/?utm_source=x&b=2#frag'), 'https://example.com/a?b=2');
});

test('canonicalUrl bỏ utm_*, fbclid, gclid và sắp xếp query', () => {
  assert.equal(canonicalUrl('https://x.com/p?z=1&fbclid=abc&a=2&gclid=q&utm_medium=m'), 'https://x.com/p?a=2&z=1');
});

test('canonicalUrl giữ path gốc "/" và bỏ "/" cuối', () => {
  assert.equal(canonicalUrl('https://x.com/'), 'https://x.com/');
  assert.equal(canonicalUrl('https://x.com/a/b/'), 'https://x.com/a/b');
});

test('canonicalUrl ném lỗi với URL không hợp lệ', () => {
  assert.throws(() => canonicalUrl('not a url'), /url/i);
});

test('parseDate', () => {
  assert.equal(parseDate('not a date'), null);
  assert.equal(parseDate(null), null);
  assert.equal(parseDate(undefined), null);
  assert.equal(parseDate(''), null);
  assert.equal(parseDate('2026-11-30T10:00:00+07:00'), '2026-11-30T03:00:00.000Z');
  assert.equal(parseDate(new Date('2026-01-01T00:00:00Z')), '2026-01-01T00:00:00.000Z');
  assert.equal(parseDate(1767225600000), '2026-01-01T00:00:00.000Z');
});

test('parseDate chặt: rác không thành ngày, ISO/RFC-822 đúng UTC', () => {
  for (const junk of ['12', 'Item 5', 'abc 2020', '5', 'tomorrow', '', 'yesterday-ish', '2026-02-30', '2026-13-01', 'Mon, 02 Jan 06 15:04:05 GMT', 'Mon, 02 Jan 2006 25:00:00 GMT']) {
    assert.equal(parseDate(junk), null, JSON.stringify(junk));
  }
  assert.equal(parseDate('2026-12-01'), '2026-12-01T00:00:00.000Z');
  assert.equal(parseDate('2026-12-01T10:00:00Z'), '2026-12-01T10:00:00.000Z');
  assert.equal(parseDate('2026-12-01T10:00:00.250+0700'), '2026-12-01T03:00:00.250Z');
  assert.equal(parseDate('2026-12-01T10:00'), '2026-12-01T10:00:00.000Z');
  assert.equal(parseDate('Mon, 02 Jan 2006 15:04:05 +0700'), '2006-01-02T08:04:05.000Z');
  assert.equal(parseDate('Fri, 11 Dec 2026 08:30:00 GMT'), '2026-12-11T08:30:00.000Z');
  assert.equal(parseDate('02 Jan 2006 15:04 EST'), '2006-01-02T20:04:00.000Z');
});

test('contentHash là sha256 hex ổn định', () => {
  assert.equal(contentHash('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.notEqual(contentHash('a'), contentHash('b'));
});

test('log ghi stderr, che khoá trong meta và msg', () => {
  const lines = [];
  const orig = process.stderr.write.bind(process.stderr);
  process.stderr.write = (s) => { lines.push(String(s)); return true; };
  try {
    log('info', 'hello sk-ant-SECRET123 end', { apiKey: 'sk-ant-SECRET123', token: 'ghp_x', ok: 1 });
  } finally { process.stderr.write = orig; }
  const out = lines.join('');
  assert.match(out, /hello/);
  assert.doesNotMatch(out, /SECRET123/);
  assert.doesNotMatch(out, /ghp_x/);
  assert.match(out, /"ok":1/);
});
