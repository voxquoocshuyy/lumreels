import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SECTIONS, renderResearchDoc, ResearchDocSchema } from '../src/kb/render.mjs';
import { writeResearchDoc, readResearchDoc, listResearchDocs, listResearchDocsDetailed } from '../src/kb/kb.mjs';
import { CATEGORY_INFO, CATEGORIES } from '../src/kb/categories.mjs';
import { writeTextAtomic } from '../src/storage/store.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'trendmind-kb-'));
const NOW = '2026-12-12T00:00:00.000Z';
// Fixture: dữ liệu giả dùng cho test, không phải nguồn thật.
const D = (id, over = {}) => ({
  id, sourceId: 's', url: `https://fixture.test/${id}`, canonicalUrl: `https://fixture.test/${id}`, title: `Doc ${id}`,
  publisher: 'Fixture Pub', publishedAt: '2026-12-01T00:00:00.000Z', updatedAt: null, retrievedAt: NOW,
  contentHash: 'h', topicIds: ['t1'], ...over,
});
const C = (id, kind, evidence = [], text = `claim ${id}`) => ({ id, topicId: 't1', text, kind, confidence: 'medium', evidence, createdAt: NOW });
const ev = (documentId) => ({ documentId, quote: 'q' });
const base = (over = {}) => ({
  topicId: 't1', category: 'ai-agents', slug: 'mcp-basics', title: 'MCP', researchQuestion: 'MCP là gì?',
  sections: {}, claims: [], documents: [], lastUpdated: NOW, ...over,
});

test('17 tiêu đề đúng thứ tự, mục rỗng in placeholder', () => {
  assert.equal(SECTIONS.length, 17);
  const md = renderResearchDoc(base());
  const heads = [...md.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
  assert.deepEqual(heads, SECTIONS);
  assert.match(md, /## Executive summary\n\n_Chưa có dữ liệu_/);
  assert.match(md, /## Research question\n\nMCP là gì\?/);
  assert.match(md, /## Last updated\n\n2026-12-12/);
});

test('claim có bằng chứng: nhãn kind + [n] theo thứ tự dùng đầu tiên + nguồn đầy đủ', () => {
  const md = renderResearchDoc(base({
    documents: [D('a'), D('b', { publisher: undefined, publishedAt: null })],
    claims: [C('c1', 'verified_fact', [ev('b')]), C('c2', 'company_announcement', [ev('a'), ev('b')])],
    sections: { 'Executive summary': ['Tóm tắt.'] },
  }));
  assert.match(md, /\[VERIFIED FACT[^\]]*\] claim c1 \[1\]/);
  assert.match(md, /\[COMPANY ANNOUNCEMENT[^\]]*\] claim c2 \[1\] \[2\]/);
  const src = md.split('## Sources and citations')[1].split('## Unresolved')[0];
  assert.match(src, /\[1\] Doc b — https:\/\/fixture\.test\/b/);
  assert.match(src, /Nhà xuất bản: không rõ/);
  assert.match(src, /Ngày đăng: không rõ/);
  assert.match(src, /\[2\] Doc a — https:\/\/fixture\.test\/a[\s\S]*Fixture Pub[\s\S]*2026-12-01[\s\S]*Ngày thu thập: 2026-12-12/);
});

test('inference/hypothesis/prediction: nhãn rõ, không [n]', () => {
  const md = renderResearchDoc(base({
    documents: [D('a')],
    claims: [C('i', 'inference', [ev('a')]), C('h', 'hypothesis'), C('p', 'prediction')],
  }));
  const dev = md.split('## Verified developments')[1].split('## Technologies')[0];
  assert.match(dev, /\[INFERENCE[^\]]*\] claim i(?! \[1\])/);
  assert.match(dev, /\[HYPOTHESIS[^\]]*\] claim h/);
  assert.match(dev, /\[PREDICTION[^\]]*\] claim p/);
  assert.doesNotMatch(dev, /\[\d+\]/);
  assert.match(md, /## Sources and citations\n\n_Chưa có dữ liệu_/);
});

test('input không hợp lệ bị từ chối', () => {
  assert.throws(() => renderResearchDoc(base({ category: 'lạ' })));
  assert.throws(() => renderResearchDoc(base({ slug: '../x' })));
  assert.throws(() => renderResearchDoc(base({ sections: { 'Mục bịa': ['x'] } })));
  assert.throws(() => renderResearchDoc(base({ sections: { 'Last updated': ['x'] } })));
  assert.throws(() => renderResearchDoc(base({ claims: [C('c', 'verified_fact', [ev('missing')])] })), /không có/);
  assert.throws(() => ResearchDocSchema.parse(base({ claims: [C('c', 'verified_fact')] })));
});

test('writeResearchDoc ghi md + json metadata; read/list hoạt động', async () => {
  const dir = tmp();
  const doc = base({ documents: [D('a'), D('unused')], claims: [C('c1', 'verified_fact', [ev('a')])] });
  const { mdPath, jsonPath } = await writeResearchDoc(dir, 'ai-agents', 'mcp-basics', doc);
  assert.equal(mdPath, path.join(dir, 'ai-agents', 'mcp-basics.md'));
  assert.ok(fs.existsSync(mdPath));
  const meta = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  assert.deepEqual(meta, { topicId: 't1', category: 'ai-agents', slug: 'mcp-basics', title: 'MCP', lastUpdated: NOW, claimIds: ['c1'], documentIds: ['a'], schemaVersion: 1 });
  const r = readResearchDoc(dir, 'ai-agents', 'mcp-basics');
  assert.equal(r.meta.slug, 'mcp-basics');
  assert.match(r.markdown, /## Research question/);
  assert.equal(readResearchDoc(dir, 'ai-agents', 'nope'), null);
  await writeResearchDoc(dir, 'ai-wallet', 'w', base({ category: 'ai-wallet', slug: 'w' }));
  assert.deepEqual(listResearchDocs(dir).map((m) => m.slug).sort(), ['mcp-basics', 'w']);
  assert.deepEqual(listResearchDocs(path.join(dir, 'khong-ton-tai')), []);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'ai-agents')).sort(), ['mcp-basics.json', 'mcp-basics.md']);
});

test('path safety: category lạ, slug traversal, doc không khớp', async () => {
  const dir = tmp();
  await assert.rejects(writeResearchDoc(dir, 'bad-cat', 'x', base({ category: 'ai-agents', slug: 'x' })), /category/);
  await assert.rejects(writeResearchDoc(dir, 'ai-agents', '../evil', base({ slug: 'mcp-basics' })), /slug/);
  await assert.rejects(writeResearchDoc(dir, 'ai-agents', 'a/b', base()), /slug/);
  await assert.rejects(writeResearchDoc(dir, 'ai-agents', 'other', base()), /không khớp/);
  assert.throws(() => readResearchDoc(dir, 'ai-agents', '../../etc'), /slug/);
  assert.throws(() => readResearchDoc(dir, '..', 'x'), /category/);
  assert.equal(fs.existsSync(path.join(dir, '..', 'evil.md')), false);
});

test('categories có nhãn cho cả 6 mảng; writeTextAtomic ghi và không để lại tmp', async () => {
  assert.equal(CATEGORIES.length, 6);
  for (const c of CATEGORIES) assert.ok(CATEGORY_INFO[c].label && CATEGORY_INFO[c].description);
  const dir = tmp(); const f = path.join(dir, 'sub', 'a.txt');
  await writeTextAtomic(f, 'xin chào'); await writeTextAtomic(f, 'v2');
  assert.equal(fs.readFileSync(f, 'utf8'), 'v2');
  assert.deepEqual(fs.readdirSync(path.dirname(f)), ['a.txt']);
});

// ---------- Task 9: carry-over từ Task 3 (render nhận văn bản do LLM sinh) ----------
const headingsOf = (md) => [...md.matchAll(/^(#{1,6})\s+(.*)$/gm)].map((m) => `${m[1]} ${m[2]}`);
const EXPECTED_HEADINGS = (title) => [`# ${title}`, ...SECTIONS.map((s) => `## ${s}`)];

test('kind opinion / independent_research: nhãn + [n]', () => {
  const md = renderResearchDoc(base({
    documents: [D('a'), D('b')],
    claims: [C('o', 'opinion', [ev('a')]), C('r', 'independent_research', [ev('b'), ev('a')])],
  }));
  assert.match(md, /\[OPINION \/ Ý kiến\] claim o \[1\]/);
  assert.match(md, /\[INDEPENDENT RESEARCH[^\]]*\] claim r \[1\] \[2\]/);
});

test('hai evidence cùng một document -> chỉ một [n]; document không dùng không vào Sources', () => {
  const md = renderResearchDoc(base({
    documents: [D('a'), D('unused')],
    claims: [C('c', 'verified_fact', [ev('a'), { documentId: 'a', quote: 'q2' }])],
  }));
  assert.match(md, /claim c \[1\] \(độ tin cậy/);
  assert.doesNotMatch(md, /\[1\] \[1\]/);
  const src = md.split('## Sources and citations')[1].split('## Unresolved')[0];
  assert.match(src, /\[1\] Doc a/);
  assert.doesNotMatch(src, /\[2\]/);
  assert.doesNotMatch(md, /Doc unused/);
});

test('văn bản chứa "__SOURCES__" không làm hỏng mục nguồn', () => {
  const md = renderResearchDoc(base({
    documents: [D('a')],
    sections: { 'Executive summary': ['Đoạn có __SOURCES__ ở trong.'] },
    claims: [C('c', 'verified_fact', [ev('a')], 'claim nhắc __SOURCES__')],
  }));
  assert.match(md, /Đoạn có __SOURCES__ ở trong\./);
  assert.match(md, /claim nhắc __SOURCES__ \[1\]/);
  const src = md.split('## Sources and citations')[1].split('## Unresolved')[0];
  assert.match(src, /\[1\] Doc a — https:\/\/fixture\.test\/a/);
});

test('markdown injection: đoạn/claim không giả được heading, hàng rào code, setext', () => {
  const evil = 'Mở đầu\n## Fake heading\n# H1 giả\n```js\nx\n```\n~~~\n<script>x</script>\nTiêu đề setext\n======\n---';
  const md = renderResearchDoc(base({
    documents: [D('a')],
    sections: { 'Executive summary': [evil], 'Background and context': ['### ba cấp'] },
    claims: [C('c', 'verified_fact', [ev('a')], 'claim\n## Fake claim heading\n```')],
    researchQuestion: 'Câu hỏi\n## Fake RQ',
  }));
  assert.deepEqual(headingsOf(md), EXPECTED_HEADINGS('MCP'));
  assert.doesNotMatch(md, /^```/m);
  assert.doesNotMatch(md, /^~~~/m);
  assert.doesNotMatch(md, /^<script/m);
  assert.match(md, /Fake heading/); // nội dung còn, chỉ bị vô hiệu hoá
});

test('title nhiều dòng không tạo heading thứ hai', () => {
  const md = renderResearchDoc(base({ title: 'MCP\n## Fake title heading' }));
  assert.equal(headingsOf(md).length, 18);
});

test('neutralise: setext "-" đơn, "\\r" đơn, U+2028/2029/0085, <h2>, hàng rào code', () => {
  const evil = ['Chữ\r-', 'Chữ\u2028## Fake A', 'Chữ\u2029# Fake B', 'Chữ\u0085## Fake C', '<h2>Fake D</h2>', '  ```', '~~~~', 'Chữ\n=', 'a\r\n---'];
  const md = renderResearchDoc(base({ documents: [D('a')], sections: { 'Executive summary': evil }, claims: [C('c', 'verified_fact', [ev('a')], 'x\u2028## Fake E\r# F')] }));
  assert.deepEqual(headingsOf(md), EXPECTED_HEADINGS('MCP'));
  assert.doesNotMatch(md, /[\r\u2028\u2029\u0085]/);
  assert.doesNotMatch(md, /^\s*<h2/m);
  assert.doesNotMatch(md, /^ {0,3}(?:=+|-+)\s*$/m);
  assert.doesNotMatch(md, /^\s*(```|~~~)/m);
  assert.match(md, /Fake D/);
});

test('C7: report JSON hỏng bị bỏ qua và liệt kê trong errors[], không làm hỏng cả danh sách', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tm-kb-bad-'));
  fs.mkdirSync(path.join(dir, CATEGORIES[0]), { recursive: true });
  fs.writeFileSync(path.join(dir, CATEGORIES[0], 'x.json'), '{hỏng');
  fs.writeFileSync(path.join(dir, CATEGORIES[0], 'y.json'), '{"topicId":"t","title":"ok"}');
  const r = listResearchDocsDetailed(dir);
  assert.equal(r.docs.length, 1); assert.equal(r.errors.length, 1); assert.match(r.errors[0].file, /x\.json$/);
  assert.equal(listResearchDocs(dir).length, 1);
});
