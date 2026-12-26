// Kiểm báo cáo mẫu THẬT (seed/real + knowledge/<category>/*.md): nguồn thật, quote là chuỗi con thật, B2A giữ giả thuyết, script không tự duyệt.
// Test chỉ đọc file đã commit trong repo (không mạng); mọi guarantee kiểm bằng code (validateClaims, checkScript).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { SECTIONS } from '../src/kb/render.mjs';
import { CATEGORIES, EVIDENCE_REQUIRED_KINDS, ClaimSchema, DocumentSchema, TopicSchema, ScriptSchema } from '../src/storage/schemas.mjs';
import { validateClaims, MAX_QUOTE, documentText, normalize } from '../src/research/evidence.mjs';
import { checkScript, errorsOf } from '../src/content/check.mjs';
import { DEFAULTS } from '../src/config/index.mjs';
import { createRepos } from '../src/storage/repos.mjs';
import { loadRealSeed } from '../src/seed-real.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REAL = path.join(ROOT, 'seed', 'real');
const KNOW = path.join(ROOT, 'knowledge');
const readJ = (f) => JSON.parse(fs.readFileSync(path.join(REAL, f), 'utf8'));
const docs = readJ('documents.json'); const claims = readJ('claims.json'); const topics = readJ('topics.json'); const scripts = readJ('scripts.json');
const docById = new Map(docs.map((d) => [d.id, d]));
const repoLike = { documents: { get: (id) => docById.get(id) ?? null } };
const reports = CATEGORIES.flatMap((cat) => {
  let names = []; try { names = fs.readdirSync(path.join(KNOW, cat)).filter((n) => n.endsWith('.md')); } catch { /* chưa có */ }
  return names.map((n) => ({ cat, slug: n.replace(/\.md$/, ''), md: fs.readFileSync(path.join(KNOW, cat, n), 'utf8'), meta: JSON.parse(fs.readFileSync(path.join(KNOW, cat, n.replace(/\.md$/, '.json')), 'utf8')) }));
});

test('mỗi category có >=1 báo cáo mẫu; topic proposed + sample', () => {
  for (const c of CATEGORIES) assert.ok(reports.some((r) => r.cat === c), `thiếu báo cáo cho ${c}`);
  for (const t of topics) { TopicSchema.parse(t); assert.equal(t.sample, true); assert.notEqual(t.status, 'approved'); assert.notEqual(t.demo, true); }
});

test('không bản ghi nào demo:true; mọi bản ghi sample:true', () => {
  for (const r of [...docs, ...claims, ...topics, ...scripts]) { assert.notEqual(r.demo, true, r.id); assert.equal(r.sample, true, r.id); }
});

for (const r of reports) {
  test(`báo cáo ${r.cat}/${r.slug}: 17 mục đúng thứ tự`, () => {
    assert.deepEqual([...r.md.matchAll(/^## (.+)$/gm)].map((m) => m[1]), SECTIONS);
  });
  test(`báo cáo ${r.cat}/${r.slug}: claim + evidence + URL`, () => {
    const cl = r.meta.claimIds.map((id) => claims.find((c) => c.id === id) ?? assert.fail(`claim ${id} không có trong seed/real/claims.json`));
    assert.ok(cl.length >= 8, 'cần >=8 claim');
    assert.ok(new Set(cl.map((c) => c.kind)).size >= 4, 'cần nhiều loại claim');
    assert.ok(r.meta.documentIds.length >= 4, 'cần >=4 nguồn được dẫn');
    for (const c of cl) {
      ClaimSchema.parse(c);
      if (EVIDENCE_REQUIRED_KINDS.includes(c.kind)) assert.ok(c.evidence.length >= 1, `${c.id}: thiếu evidence`);
      for (const e of c.evidence) {
        assert.ok(e.quote.trim().length > 0 && e.quote.length <= MAX_QUOTE, `${c.id}: quote`);
        const d = docById.get(e.documentId); assert.ok(d, `${c.id}: document ${e.documentId}`);
        assert.ok(d.url && d.publisher && d.retrievedAt, `${d.id}: thiếu url/publisher/retrievedAt`);
      }
      // số trong claim phải xuất hiện trong quote (trừ năm)
      if (EVIDENCE_REQUIRED_KINDS.includes(c.kind)) {
        const q = c.evidence.map((e) => e.quote).join(' ');
        for (const n of c.text.match(/(?<![\p{L}\p{N}_.-])\d+(?:[.,]\d+)*(?![\p{L}\p{N}_-])/gu) ?? []) {
          const year = /^(19|20)\d\d$/.test(n);
          assert.ok(year || q.includes(n), `${c.id}: số "${n}" không có trong quote`);
        }
      }
    }
    const v = validateClaims(cl.map((c) => ({ text: c.text, kind: c.kind, confidence: c.confidence, evidence: c.evidence })), repoLike);
    assert.deepEqual(v.rejected, [], 'validateClaims phải nhận hết');
    const urls = new Set(docs.flatMap((d) => [d.url, d.canonicalUrl]));
    const inMd = [...r.md.matchAll(/https?:\/\/[^\s)\]>]+/g)].map((m) => m[0]);
    assert.ok(inMd.length >= 4);
    for (const u of inMd) assert.ok(urls.has(u), `URL ${u} không có trong seed/real/documents.json`);
  });
}

test('documents: schema, excerpt <=500, nguồn thật (không example.com), tier', () => {
  for (const d of docs) {
    DocumentSchema.parse(d);
    assert.ok((d.excerpt ?? '').length > 0 && d.excerpt.length <= 500, d.id);
    assert.ok(!/example\.(com|org)|fixture\.test|\.test\//.test(d.url), d.url);
    assert.ok(['primary', 'secondary'].includes(d.sourceTier), `${d.id}: sourceTier`);
    assert.ok(Number.isNaN(Date.parse(d.retrievedAt)) === false);
    if (d.publishedAt !== null) assert.ok(!Number.isNaN(Date.parse(d.publishedAt)));
    assert.ok(normalize(documentText(d)).includes(normalize(d.excerpt)));
  }
});

test('agent-economy: không verified_fact / independent_research; B2A là giả thuyết', () => {
  const t = topics.find((x) => x.category === 'agent-economy'); assert.ok(t);
  const cl = claims.filter((c) => c.topicId === t.id);
  assert.ok(cl.length >= 8);
  for (const c of cl) assert.ok(!['verified_fact', 'independent_research'].includes(c.kind), `${c.id}: ${c.kind}`);
  assert.ok(cl.some((c) => c.kind === 'hypothesis'));
});

test('claim ai-wallet nhắc x402/agentic commerce cũng không là verified_fact/independent_research (b2a.mjs)', () => {
  const t = topics.find((x) => x.category === 'ai-wallet');
  for (const c of claims.filter((x) => x.topicId === t.id)) assert.ok(!['verified_fact', 'independent_research'].includes(c.kind), c.id);
});

test('scripts mẫu: 4 series, draft, không dấu duyệt, checkScript không có error', () => {
  assert.equal(scripts.length, 4);
  assert.deepEqual(new Set(scripts.map((s) => s.series)), new Set(['ai-radar', 'ai-business-shift', 'agent-economy', 'build-with-ai']));
  for (const s of scripts) {
    ScriptSchema.parse(s);
    assert.ok(['draft', 'pending_approval'].includes(s.status));
    assert.ok(!['approved', 'exported'].includes(s.status));
    for (const k of ['approvedBy', 'approvedByType', 'approvedAt', 'jobId']) assert.equal(s[k], undefined, `${s.id}.${k}`);
    const topic = topics.find((t) => t.id === s.topicId); assert.ok(topic);
    const errs = errorsOf(checkScript(s, claims.filter((c) => c.topicId === s.topicId), { bannedWords: DEFAULTS.bannedWords, topic }));
    assert.deepEqual(errs, [], s.id);
  }
});

test('loadRealSeed idempotent: lần 2 thêm 0; từ chối ghi đè bản ghi khác', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trendmind-real-'));
  const repos = await createRepos(dir);
  const a = await loadRealSeed(repos);
  assert.equal(a.documents, docs.length); assert.equal(a.claims, claims.length); assert.equal(a.topics, topics.length); assert.equal(a.scripts, scripts.length);
  const b = await loadRealSeed(repos);
  assert.deepEqual(b, { sources: 0, documents: 0, topics: 0, claims: 0, ideas: 0, scripts: 0 });
  for (const s of repos.scripts.list()) assert.equal(s.status, 'draft');
  const t = repos.topics.get(topics[0].id);
  await repos.topics.upsert({ ...t, title: `${t.title} (đã sửa)` });
  await assert.rejects(() => loadRealSeed(repos), /ghi đè|khác/);
});

test('mục "Verified developments" chỉ chứa verified_fact / independent_research (không inference/hypothesis/prediction/opinion/công bố công ty)', () => {
  for (const c of claims) if (c.section === 'Verified developments') assert.ok(['verified_fact', 'independent_research'].includes(c.kind), `${c.id}: ${c.kind}`);
  for (const r of reports) {
    const body = r.md.split('## Verified developments')[1].split('\n## ')[0];
    assert.ok(!/\[(INFERENCE|HYPOTHESIS|PREDICTION|OPINION|COMPANY ANNOUNCEMENT)/.test(body), `${r.cat}: mục Verified có claim sai loại`);
  }
});

test('verified_fact chỉ dựa trên tài liệu tier primary (sourceTier); tier không nói gì về tính độc lập', () => {
  for (const c of claims.filter((x) => x.kind === 'verified_fact')) for (const e of c.evidence) assert.equal(docById.get(e.documentId).sourceTier, 'primary', c.id);
});

test('loadRealSeed: trùng id claim ở topic KHÁC cũng bị từ chối (khoá theo id xuyên topic)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trendmind-real-')); const repos = await createRepos(dir);
  await loadRealSeed(repos);
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'trendmind-real-')); const repos2 = await createRepos(dir2);
  // user đã có claim cùng id nhưng gắn topic khác -> không được thêm bản thứ hai
  const c = claims[0]; const other = topics.find((t) => t.id !== c.topicId);
  await repos2.topics.upsert({ ...other }); await repos2.documents.add(docs.find((d) => d.id === c.evidence[0].documentId));
  await repos2.claims.add({ ...c, topicId: other.id });
  await assert.rejects(() => loadRealSeed(repos2), /ghi đè|khác/);
  assert.equal(repos2.claims.list().filter((x) => x.id === c.id).length, 1);
});

test('CLI seed --real: chạy 2 lần trong data dir tạm, lần 2 +0', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trendmind-cli-'));
  fs.writeFileSync(path.join(dir, 'none.json'), '{}');
  const env = { ...process.env, TRENDMIND_DATA_DIR: path.join(dir, 'data'), TRENDMIND_KNOWLEDGE_DIR: path.join(dir, 'k'), TRENDMIND_CONFIG_PATH: path.join(dir, 'none.json') };
  const run = () => spawnSync(process.execPath, [path.join(ROOT, 'cli.mjs'), 'seed', '--real'], { env, encoding: 'utf8' });
  const a = run(); assert.equal(a.status, 0, a.stderr);
  const b = run(); assert.equal(b.status, 0, b.stderr);
  assert.match(a.stdout, new RegExp(`\\+${docs.length} tài liệu`));
  assert.match(b.stdout, /\+0 tài liệu/); assert.match(b.stdout, /\+0 claim/);
  assert.match(a.stdout, /CẢNH BÁO: knowledgeDir/); // knowledgeDir tạm không có báo cáo -> phải cảnh báo
  const ok = spawnSync(process.execPath, [path.join(ROOT, 'cli.mjs'), 'seed', '--real'], { env: { ...env, TRENDMIND_KNOWLEDGE_DIR: KNOW }, encoding: 'utf8' });
  assert.match(ok.stdout, /Thư viện đọc báo cáo/);
});
