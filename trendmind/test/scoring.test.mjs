import { test } from 'node:test';
import { bestMs } from './helpers/timing.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRepos } from '../src/storage/repos.mjs';
import { loadConfig } from '../src/config/index.mjs';
import { loadSeed } from '../src/seed.mjs';
import { createOfflineProvider } from '../src/llm/offline.mjs';
import {
  computeScore, bucketOf, confidenceOf, scoreTopic, scoreAll, effective, effectiveDetail, adjust, history,
  OVERCLAIM_WORDS, hasOverclaim, sanitizeRationale,
} from '../src/scoring/engine.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'trendmind-score-'));
const NOW = '2026-12-12T00:00:00.000Z';
const LATER = '2026-12-13T00:00:00.000Z';
const daysAgo = (n) => new Date(Date.parse(NOW) - n * 86_400_000).toISOString();
const config = loadConfig({}, '/nonexistent.json');
const W = config.scoring.weights;
const T = config.scoring.buckets;
const ALL = (v) => ({ momentum: v, growth: v, business: v, viral: v, differentiation: v, credibility: v });

async function mk({ topic = {}, docs = [], claims = [], sources } = {}) {
  const repos = await createRepos(tmp());
  for (const s of sources ?? [
    { id: 's1', type: 'rss', name: 'S1', url: 'https://s1.example/feed', tier: 1, enabled: true, verified: true, failCount: 0 },
    { id: 's2', type: 'rss', name: 'S2', url: 'https://s2.example/feed', tier: 2, enabled: true, verified: true, failCount: 0 },
  ]) await repos.sources.upsert(s);
  await repos.topics.upsert({ id: 't1', category: 'ai-agents', slug: 't1', title: 'Chủ đề thử nghiệm', status: 'approved', ...topic });
  for (const [i, d] of docs.entries()) {
    await repos.documents.add({
      sourceId: d.sourceId ?? 's1', url: d.url ?? `https://site${i}.example/p/${i}`, title: d.title ?? `Bài ${i}`, publisher: d.publisher,
      publishedAt: d.publishedAt ?? daysAgo(1), updatedAt: null, retrievedAt: NOW, topicIds: ['t1'], ...(d.metrics ? { metrics: d.metrics } : {}), ...(d.demo ? { demo: true } : {}),
    });
  }
  for (const c of claims) await repos.claims.add({ topicId: 't1', createdAt: NOW, confidence: 'low', evidence: [], ...c });
  return repos;
}
const docsList = (repos) => repos.documents.list();
const fakeLlm = (data, name = 'fake') => ({ name, async complete() { return { data, usage: { inTokens: 10, outTokens: 5, costUsd: 0.01 } }; } });
const comp4 = (over = {}) => ({
  growth: { score: 70, rationale: 'Growth 70 do nhiều bài mới.', evidenceIds: [] },
  business: { score: 70, rationale: 'Business 70 theo claim.', evidenceIds: [] },
  viral: { score: 40, rationale: 'Viral 40.', evidenceIds: [] },
  differentiation: { score: 50, rationale: 'Differentiation 50.', evidenceIds: [] }, ...over,
});

// ---- công thức ----
test('computeScore: toàn 100 -> 100, toàn 0 -> 0, ví dụ brief -> 58', () => {
  assert.equal(computeScore(ALL(100), W), 100);
  assert.equal(computeScore(ALL(0), W), 0);
  assert.equal(computeScore({ momentum: 80, growth: 60, business: 50, viral: 40, differentiation: 30, credibility: 70 }, W), 58);
});

test('computeScore: làm tròn 1 chữ số', () => {
  const t = computeScore({ momentum: 33, growth: 33, business: 33, viral: 33, differentiation: 33, credibility: 34 }, W);
  assert.equal(t, 33.1);
});

test('computeScore: ngoài [0,100], NaN, Infinity, thiếu, không phải số -> throw', () => {
  for (const bad of [101, -1, NaN, Infinity, -Infinity, undefined, null, '50']) {
    assert.throws(() => computeScore({ ...ALL(50), viral: bad }, W), /viral/, String(bad));
  }
});

test('computeScore: trọng số tổng khác 1 hoặc không hợp lệ -> throw', () => {
  assert.throws(() => computeScore(ALL(50), { ...W, momentum: 0.3 }), /Tổng trọng số/);
  assert.throws(() => computeScore(ALL(50), { ...W, momentum: NaN }), /Trọng số/);
  assert.throws(() => computeScore(ALL(50), { ...W, momentum: -0.25, growth: 0.7 }), /Trọng số/);
});

test('config: trọng số tổng khác 1 bị từ chối; mặc định tổng 1; trần B2A mặc định 60', () => {
  const f = path.join(tmp(), 'c.json');
  fs.writeFileSync(f, JSON.stringify({ scoring: { weights: { momentum: 0.5 } } }));
  assert.throws(() => loadConfig({}, f), /tổng trọng số/);
  assert.equal(config.scoring.b2aBusinessCeiling, 60);
  assert.ok(Math.abs(Object.values(W).reduce((a, b) => a + b, 0) - 1) < 1e-9);
});

// ---- bucket ----
test('bucketOf: biên ngưỡng (>= / <=) và thứ tự ưu tiên', () => {
  const c = (momentum, growth, business) => ({ ...ALL(0), momentum, growth, business });
  assert.equal(bucketOf(c(70, 0, 0), T), 'trending_now');
  assert.equal(bucketOf(c(69.9, 0, 0), T), 'unclassified');
  assert.equal(bucketOf(c(100, 100, 100), T), 'trending_now'); // trending ưu tiên
  assert.equal(bucketOf(c(40, 65, 0), T), 'emerging');
  assert.equal(bucketOf(c(39, 65, 0), T), 'unclassified');
  assert.equal(bucketOf(c(40, 64, 0), T), 'unclassified');
  assert.equal(bucketOf(c(50, 65, 65), T), 'long_term'); // vùng chồng lấn + business cao -> long_term
  assert.equal(bucketOf(c(50, 65, 64), T), 'emerging');  // business thấp hơn ngưỡng -> emerging
  assert.equal(bucketOf(c(51, 65, 65), T), 'emerging');  // momentum > 50 không còn long_term
  assert.equal(bucketOf(c(10, 65, 65), T), 'long_term');
  assert.equal(bucketOf(c(10, 64, 65), T), 'unclassified');
  assert.equal(bucketOf(c(10, 65, 64), T), 'unclassified');
});

// ---- confidence ----
test('confidenceOf: ngưỡng low / medium / high', () => {
  assert.equal(confidenceOf({ evidenceCount: 2, distinctSources: 5, tier1Sources: 2 }), 'low');
  assert.equal(confidenceOf({ evidenceCount: 20, distinctSources: 1, tier1Sources: 1 }), 'low');
  assert.equal(confidenceOf({ evidenceCount: 0, distinctSources: 0, tier1Sources: 0 }), 'low');
  assert.equal(confidenceOf({ evidenceCount: 3, distinctSources: 2, tier1Sources: 0 }), 'medium');
  assert.equal(confidenceOf({ evidenceCount: 8, distinctSources: 3, tier1Sources: 0 }), 'medium');
  assert.equal(confidenceOf({ evidenceCount: 7, distinctSources: 3, tier1Sources: 1 }), 'medium');
  assert.equal(confidenceOf({ evidenceCount: 8, distinctSources: 2, tier1Sources: 1 }), 'medium');
  assert.equal(confidenceOf({ evidenceCount: 8, distinctSources: 3, tier1Sources: 1 }), 'high');
});

// ---- sanitiser ----
test('sanitizeRationale: từ khẳng định tuyệt đối bị loại', () => {
  for (const w of ['chắc chắn', 'guaranteed', 'sure to', 'certain']) assert.ok(OVERCLAIM_WORDS.includes(w));
  for (const w of ['Xu hướng này chắc chắn tăng', 'It is GUARANTEED to grow', 'Sure to win', 'a certain outcome', 'Không CHẮC CHẮN']) {
    assert.equal(sanitizeRationale(w), null, w);
    assert.ok(hasOverclaim(w));
  }
  assert.equal(sanitizeRationale('  Tăng đều trong 7 ngày  '), 'Tăng đều trong 7 ngày');
  assert.equal(sanitizeRationale('   '), null);
});

// ---- scoreTopic: dữ liệu ----
test('scoreTopic: Momentum/Credibility từ dữ liệu, bản ghi đủ trường, rationale không rỗng, không từ cấm', async () => {
  const repos = await mk({ docs: [{ sourceId: 's1' }, { sourceId: 's1' }, { sourceId: 's2' }] });
  const r = await scoreTopic('t1', { repos, config, now: NOW });
  assert.equal(r.components.momentum, 75); // 3 domain / 7 ngày: min(60, 45) -> 45/60*100, chưa có snapshot
  assert.equal(r.components.credibility, Math.round((3 * 90 + 2 * 70) / 5)); // tier1 w3 r90, tier2 w2 r70
  assert.equal(r.configVersion, config.scoring.version);
  assert.equal(r.total, computeScore(r.components, W));
  assert.equal(r.bucket, bucketOf(r.components, T));
  assert.equal(r.proposedBy, 'rule');
  assert.ok(r.rationale.length > 0);
  assert.ok(!hasOverclaim(r.rationale));
  assert.equal(r.dataBasis.metricGrowth, null);
  assert.match(r.rationales.momentum, /chưa có snapshot/);
  assert.notEqual(r.confidence, 'high'); // chưa có snapshot
  assert.equal(history('t1', repos).length, 1);
  assert.equal(repos.runs.list('score').length, 1);
  assert.equal(repos.runs.last('score').status, 'ok');
});

test('scoreTopic: Momentum chỉ đếm nguồn độc lập (cùng domain = 1) và cửa sổ 7/30 ngày', async () => {
  const repos = await mk({ docs: [
    { url: 'https://same.example/a' }, { url: 'https://www.same.example/b' }, // 1 nguồn trong 7 ngày
    { url: 'https://old.example/c', publishedAt: daysAgo(20) },              // chỉ trong 30 ngày
    { url: 'https://older.example/d', publishedAt: daysAgo(90) },            // ngoài cửa sổ
  ] });
  const r = await scoreTopic('t1', { repos, config, now: NOW });
  assert.equal(r.dataBasis.sources7d, 1);
  assert.equal(r.dataBasis.sources30d, 2);
  assert.equal(r.components.momentum, Math.round(((15 + 5) / 60) * 100));
});

test('scoreTopic: hai lần -> 2 dòng lịch sử, dòng đầu không đổi từng byte', async () => {
  const repos = await mk({ docs: [{}, {}] });
  await scoreTopic('t1', { repos, config, now: NOW });
  const file = path.join(repos.dataDir, 'scores.jsonl');
  const first = fs.readFileSync(file, 'utf8').split('\n')[0];
  await scoreTopic('t1', { repos, config, now: LATER });
  const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
  assert.equal(lines.length, 2);
  assert.equal(lines[0], first);
  assert.equal(history('t1', repos).length, 2);
});

test('snapshot chỉ số: lần đầu không có tăng trưởng, lần hai tính được từ snapshot trước', async () => {
  const repos = await mk({ docs: [{ metrics: { stars: 100 } }, { metrics: { points: 50, comments: 9 } }] });
  const r1 = await scoreTopic('t1', { repos, config, now: NOW });
  assert.equal(r1.dataBasis.metricGrowth, null);
  const snaps = repos.docMetrics.list({ topicId: 't1' });
  assert.equal(snaps.length, 2);
  assert.deepEqual(snaps.map((s) => s.metrics).sort((a, b) => (a.stars ? -1 : 1)), [{ stars: 100 }, { points: 50, comments: 9 }]);
  // tài liệu là append-only: giả lập lần thu thập sau có sao/điểm cao hơn bằng repos bọc
  const grown = { ...repos, documents: { ...repos.documents, list: () => repos.documents.list().map((d) => ({ ...d, metrics: d.metrics.stars ? { stars: 150 } : { points: 75, comments: 9 } })) } };
  const r2 = await scoreTopic('t1', { repos: grown, config, now: LATER });
  assert.deepEqual(r2.dataBasis.metricGrowth, { prev: 150, cur: 225, docs: 2, rel: 0.5 });
  assert.equal(r2.components.momentum, 30 + 40); // 2 nguồn/7 ngày = 30, + min(40, 0.5*200); có snapshot nên thang 60+40
  assert.match(r2.rationales.momentum, /\+50%/);
});

test('snapshot: không có chỉ số thì không ghi; tài liệu giảm sao -> tăng trưởng âm kẹp ở 0', async () => {
  const repos = await mk({ docs: [{}, { metrics: { stars: 100 } }] });
  await scoreTopic('t1', { repos, config, now: NOW });
  assert.equal(repos.docMetrics.list().length, 1);
  const shrunk = { ...repos, documents: { ...repos.documents, list: () => repos.documents.list().map((d) => (d.metrics ? { ...d, metrics: { stars: 40 } } : d)) } };
  const r = await scoreTopic('t1', { repos: shrunk, config, now: LATER });
  assert.ok(r.dataBasis.metricGrowth.rel < 0);
  assert.equal(r.components.momentum, 30 + 0); // 2 domain: 30 + 0 tăng trưởng
});

// ---- LLM ----
test('LLM lỗi -> rơi về luật offline, proposedBy rule, không throw, JobRun partial', async () => {
  const repos = await mk({ docs: [{}, {}, {}] });
  const llm = { name: 'boom', async complete() { throw new Error('llm sập key=sk-abcdef1234567890'); } };
  const r = await scoreTopic('t1', { repos, config, llm, now: NOW });
  assert.equal(r.proposedBy, 'rule');
  assert.ok(r.notes.some((n) => n.startsWith('LLM lỗi')));
  assert.ok(!r.notes.join(' ').includes('sk-abcdef1234567890')); // bí mật bị che
  assert.equal(repos.runs.last('score').status, 'partial');
});

test('LLM tốt: proposedBy llm, evidenceIds lạ bị bỏ (ghi chú), id thật giữ, claimId quy về tài liệu, usage ghi vào JobRun', async () => {
  const r2 = await mk({ docs: [{}, {}] });
  const [d0, d1] = docsList(r2);
  await r2.claims.add({ id: 'clm_x', topicId: 't1', text: 'Công bố', kind: 'company_announcement', confidence: 'medium', createdAt: NOW, evidence: [{ documentId: d1.id, quote: 'trích dẫn thử' }] });
  const llm = fakeLlm(comp4({
    growth: { score: 70, rationale: 'Tăng.', evidenceIds: [d0.id, 'doc_bia_dat', 'clm_x', 'clm_khong_co'] },
  }));
  const r = await scoreTopic('t1', { repos: r2, config, llm, now: NOW });
  assert.equal(r.proposedBy, 'llm');
  assert.ok(r.evidenceIds.includes(d0.id) && r.evidenceIds.includes(d1.id));
  assert.ok(!r.evidenceIds.includes('doc_bia_dat') && !r.evidenceIds.includes('clm_x'));
  assert.ok(r.notes.some((n) => /growth: bỏ 2 evidenceId không tồn tại/.test(n)));
  assert.equal(r.components.growth, 70);
  const run = r2.runs.last('score');
  assert.equal(run.status, 'ok');
  assert.deepEqual([run.stats.inTokens, run.stats.outTokens, run.stats.costUsd, run.stats.provider], [10, 5, 0.01, 'fake']);
});

test('LLM rationale chứa từ khẳng định tuyệt đối -> thay bằng rationale theo luật', async () => {
  const repos = await mk({ docs: [{}, {}] });
  const llm = fakeLlm(comp4({ viral: { score: 90, rationale: 'Chắc chắn sẽ viral, guaranteed', evidenceIds: [] } }));
  const r = await scoreTopic('t1', { repos, config, llm, now: NOW });
  assert.ok(!hasOverclaim(r.rationale));
  assert.ok(!hasOverclaim(JSON.stringify(r.rationales)));
  assert.match(r.rationales.viral, /^Viral /);
  assert.ok(r.notes.some((n) => /viral: rationale chứa từ khẳng định/.test(n)));
  assert.equal(r.proposedBy, 'llm+rule'); // C1: không còn trình bày là thuần 'llm'
});

test('provider offline thật (handler score-suggest) -> proposedBy rule, usage 0', async () => {
  const repos = await mk({ docs: [{}, {}, {}] });
  const r = await scoreTopic('t1', { repos, config, llm: createOfflineProvider(), now: NOW });
  assert.equal(r.proposedBy, 'rule');
  assert.deepEqual(r.notes, []);
  const viaRule = await scoreTopic('t1', { repos, config, now: LATER });
  assert.deepEqual(r.components, viaRule.components); // handler = luật trực tiếp
  assert.equal(repos.runs.list('score')[0].stats.costUsd, 0);
});

// ---- B2A ----
test('B2A: Business bị chặn trần 60 khi chưa có evidence mạnh, rationale nêu giả thuyết', async () => {
  const repos = await mk({ topic: { category: 'agent-economy' }, docs: [{}, {}, {}] });
  const llm = fakeLlm(comp4({ business: { score: 95, rationale: 'Thị trường lớn.', evidenceIds: [] } }));
  const r = await scoreTopic('t1', { repos, config, llm, now: NOW });
  assert.equal(r.components.business, 60);
  assert.match(r.rationales.business, /giả thuyết/);
  assert.match(r.rationale, /giả thuyết/);
});

test('B2A: opinion/hypothesis không gỡ trần; company_announcement có evidence gỡ trần', async () => {
  const repos = await mk({ topic: { category: 'agent-economy' }, docs: [{}, {}, {}] });
  const d0 = docsList(repos)[0];
  await repos.claims.add({ topicId: 't1', text: 'Ý kiến', kind: 'opinion', confidence: 'low', createdAt: NOW, evidence: [{ documentId: d0.id, quote: 'trích dẫn ý kiến' }] });
  await repos.claims.add({ topicId: 't1', text: 'Giả thuyết', kind: 'hypothesis', confidence: 'low', createdAt: NOW });
  const llm = fakeLlm(comp4({ business: { score: 95, rationale: 'Lớn.', evidenceIds: [] } }));
  assert.equal((await scoreTopic('t1', { repos, config, llm, now: NOW })).components.business, 60);
  await repos.claims.add({ topicId: 't1', text: 'Công bố', kind: 'company_announcement', confidence: 'medium', createdAt: NOW, evidence: [{ documentId: d0.id, quote: 'trích dẫn công bố' }] });
  const r = await scoreTopic('t1', { repos, config, llm, now: LATER });
  assert.equal(r.components.business, 95);
  assert.match(r.rationales.business, /giả thuyết/); // vẫn nhắc trạng thái giả thuyết
});

test('B2A: chủ đề khác nhóm nhưng tiêu đề nhắc B2A cũng bị chặn; trần lấy từ config', async () => {
  const repos = await mk({ topic: { category: 'ai-business', title: 'Thị trường agent-to-agent commerce' }, docs: [{}, {}] });
  const llm = fakeLlm(comp4({ business: { score: 99, rationale: 'Lớn.', evidenceIds: [] } }));
  const cfg = loadConfig({}, '/nonexistent.json'); cfg.scoring.b2aBusinessCeiling = 45;
  assert.equal((await scoreTopic('t1', { repos, config: cfg, llm, now: NOW })).components.business, 45);
});

test('chủ đề thường: Business không bị chặn', async () => {
  const repos = await mk({ docs: [{}, {}] });
  const r = await scoreTopic('t1', { repos, config, llm: fakeLlm(comp4({ business: { score: 95, rationale: 'Lớn.', evidenceIds: [] } })), now: NOW });
  assert.equal(r.components.business, 95);
});

// ---- demo ----
test('demo: điểm từ tài liệu toàn demo có demo:true; trộn thật thì không', async () => {
  const onlyDemo = await mk({ docs: [{ demo: true }, { demo: true }] });
  assert.equal((await scoreTopic('t1', { repos: onlyDemo, config, now: NOW })).demo, true);
  const mixed = await mk({ docs: [{ demo: true }, {}] });
  assert.equal((await scoreTopic('t1', { repos: mixed, config, now: NOW })).demo, undefined);
});

// ---- điều chỉnh ----
test('adjust/effective: lấy điều chỉnh mới nhất theo thành phần, lịch sử gốc giữ nguyên', async () => {
  const repos = await mk({ docs: [{}, {}] });
  const rec = await scoreTopic('t1', { repos, config, now: NOW });
  assert.deepEqual(effective('t1', repos), rec.components);
  const before = fs.readFileSync(path.join(repos.dataDir, 'scores.jsonl'), 'utf8');
  await adjust('t1', { component: 'viral', value: 10, reason: 'Ít tương tác thực tế', by: 'qa' }, { repos, now: '2026-12-12T01:00:00.000Z' });
  await adjust('t1', { component: 'viral', value: 33, reason: 'Cập nhật lại', by: 'qa' }, { repos, now: '2026-12-12T02:00:00.000Z' });
  await adjust('t1', { component: 'growth', value: 5, reason: 'Hạ growth' }, { repos, now: '2026-12-12T02:00:00.000Z' });
  const eff = effective('t1', repos);
  assert.equal(eff.viral, 33);
  assert.equal(eff.growth, 5);
  assert.equal(eff.momentum, rec.components.momentum);
  assert.equal(fs.readFileSync(path.join(repos.dataDir, 'scores.jsonl'), 'utf8'), before);
  assert.equal(history('t1', repos).length, 1);
  assert.deepEqual(history('t1', repos)[0].components, rec.components);
  const lines = fs.readFileSync(path.join(repos.dataDir, 'adjustments.jsonl'), 'utf8').split('\n').filter(Boolean).map(JSON.parse);
  assert.equal(lines.length, 3);
  assert.deepEqual(Object.keys(effectiveDetail('t1', repos).adjustments).sort(), ['growth', 'viral']);
  assert.equal(lines[2].actor, 'user');
  // điểm mới hơn -> điều chỉnh cũ vẫn áp lên (giá trị tuyệt đối theo thành phần)
  await scoreTopic('t1', { repos, config, now: LATER });
  assert.equal(effective('t1', repos).viral, 33);
});

test('adjust: lý do rỗng, giá trị ngoài khoảng, thành phần lạ, chủ đề lạ, chưa có điểm -> throw và không ghi', async () => {
  const repos = await mk({ docs: [{}, {}] });
  await assert.rejects(() => adjust('t1', { component: 'viral', value: 10, reason: 'x' }, { repos, now: NOW }), /chưa có điểm/);
  await scoreTopic('t1', { repos, config, now: NOW });
  await assert.rejects(() => adjust('t1', { component: 'viral', value: 10, reason: '   ' }, { repos }), /Lý do/);
  await assert.rejects(() => adjust('t1', { component: 'viral', value: 10 }, { repos }), /Lý do/);
  await assert.rejects(() => adjust('t1', { component: 'viral', value: 101, reason: 'x' }, { repos }), /\[0,100\]/);
  await assert.rejects(() => adjust('t1', { component: 'viral', value: NaN, reason: 'x' }, { repos }), /\[0,100\]/);
  await assert.rejects(() => adjust('t1', { component: 'nope', value: 1, reason: 'x' }, { repos }), /Thành phần/);
  await assert.rejects(() => adjust('zz', { component: 'viral', value: 1, reason: 'x' }, { repos }), /Không tìm thấy/);
  assert.equal(repos.adjustments.byTopic('t1').length, 0);
  assert.equal(effective('zz', repos), null);
});

// ---- scoreAll ----
test('scoreAll: chỉ approved/proposed có tài liệu; còn lại bị bỏ qua kèm lý do; một JobRun cho cả lô', async () => {
  const repos = await mk({ docs: [{}, {}] });
  await repos.topics.upsert({ id: 't2', category: 'ai-agents', slug: 't2', title: 'T2', status: 'proposed' });
  await repos.topics.upsert({ id: 't3', category: 'ai-agents', slug: 't3', title: 'T3', status: 'new' });
  await repos.topics.upsert({ id: 't4', category: 'ai-agents', slug: 't4', title: 'T4', status: 'approved' }); // không tài liệu
  await repos.documents.linkTopic(docsList(repos)[0].id, 't2');
  await repos.documents.linkTopic(docsList(repos)[1].id, 't3');
  const r = await scoreAll({ repos, config, now: NOW });
  assert.deepEqual(r.scored.map((s) => s.topicId).sort(), ['t1', 't2']);
  assert.deepEqual(r.skipped.map((s) => s.topicId).sort(), ['t3', 't4']);
  assert.match(r.skipped.find((s) => s.topicId === 't3').reason, /trạng thái/);
  assert.match(r.skipped.find((s) => s.topicId === 't4').reason, /chưa có tài liệu/);
  assert.equal(repos.runs.list('score').length, 1);
  assert.equal(repos.runs.last('score').stats.scored, 2);
  assert.equal(repos.scores.history('t3').length, 0);
});

test('scoreTopic: chủ đề không tồn tại -> throw', async () => {
  const repos = await mk();
  await assert.rejects(() => scoreTopic('nope', { repos, config, now: NOW }), /Không tìm thấy/);
});

test('rationale offline của dữ liệu seed không chứa từ cấm', async () => {
  const repos = await createRepos(tmp());
  await loadSeed(repos);
  for (const t of repos.topics.list()) {
    const r = await scoreTopic(t.id, { repos, config, now: NOW });
    assert.ok(r.rationale.length > 0);
    assert.ok(!hasOverclaim(r.rationale), t.id);
    assert.equal(r.demo, true);
    for (const v of Object.values(r.rationales)) assert.ok(v.length > 0 && !hasOverclaim(v));
  }
  const agentEco = history('topic_demo_5', repos)[0];
  assert.ok(agentEco.components.business <= 60);
});

// ================= Fix round 1 =================
import { registrableDomain } from '../src/scoring/components.mjs';
import { finalizeRationales } from '../src/scoring/engine.mjs';
import { foldForMatch } from '../src/util/fold.mjs';

test('fold util dùng chung: đ->d, bỏ ký tự vô hình, fullwidth', () => {
  assert.equal(foldForMatch('Đây'), 'day');
  assert.equal(foldForMatch('ｇｕａｒａｎｔｅｅｄ'), 'guaranteed');
  assert.equal(foldForMatch('a​b­c'), 'abc');
});

test('hasOverclaim: các dạng lách (vô hình, khoảng trắng kép, gạch nối, soft hyphen, fullwidth, không dấu, NFD, chữ giống Latin)', () => {
  const bad = [
    'ch​ắc chắn', 'chắc  chắn', 'chắc-chắn', 'chắc ch­ắn', 'ｇｕａｒａｎｔｅｅｄ', 'chac chan', 'CHẮC CHẮN', 'chắc chắn'.normalize('NFD'),
    'chắc_chắn', 'sure  to grow', 'sure-to', 'It is certain', 'certainly rises', 'definitely up', 'without a doubt', 'we guarantee it', 'chắc 100%', 'сertain', 'đã chắc chắn sẽ tăng',
  ];
  for (const t of bad) assert.ok(hasOverclaim(t), JSON.stringify(t));
  for (const t of ['uncertain outcome', 'uncertainty remains', 'Không đủ dữ liệu', 'cần theo dõi thêm', 'ensure toward']) assert.ok(!hasOverclaim(t), t);
});

test('LLM trả rationale dạng lách -> không bao giờ lưu overclaim (rationale cuối và từng mục)', async () => {
  const repos = await mk({ docs: [{}, {}, {}] });
  const llm = fakeLlm(comp4({
    growth: { score: 70, rationale: 'Sẽ tăng ch​ắc  chắn', evidenceIds: [] },
    business: { score: 70, rationale: 'We guarantee growth', evidenceIds: [] },
    viral: { score: 40, rationale: 'chac-chan viral', evidenceIds: [] },
    differentiation: { score: 50, rationale: 'DEFINITELY unique', evidenceIds: [] },
  }));
  const r = await scoreTopic('t1', { repos, config, llm, now: NOW });
  assert.ok(!hasOverclaim(r.rationale));
  for (const v of Object.values(r.rationales)) assert.ok(v.length > 0 && !hasOverclaim(v));
});

test('finalizeRationales: mục chứa overclaim bị thay bằng bản dự phòng sạch, không bao giờ trả overclaim', () => {
  const out = finalizeRationales({ a: 'Chắc chắn tăng', b: 'ổn' }, { a: 'Tăng vừa phải', b: 'x' });
  assert.equal(out.a, 'Tăng vừa phải'); assert.equal(out.b, 'ổn');
  const out2 = finalizeRationales({ a: 'Chắc chắn tăng' }, { a: 'cũng guaranteed' });
  assert.ok(out2.a.length > 0 && !hasOverclaim(out2.a));
});

test('MIN_SNAPSHOT_AGE: chấm lại trong 1 phút -> momentum không rớt, growth null', async () => {
  const repos = await mk({ docs: [{ metrics: { stars: 100 } }, { metrics: { points: 50 } }] });
  const r1 = await scoreTopic('t1', { repos, config, now: NOW });
  const r2 = await scoreTopic('t1', { repos, config, now: new Date(Date.parse(NOW) + 60_000).toISOString() });
  assert.equal(r2.dataBasis.metricGrowth, null);
  assert.equal(r2.components.momentum, r1.components.momentum);
  assert.match(r2.rationales.momentum, /chưa có snapshot/);
});

test('snapshot cũ >= 24h: tăng trưởng dương, giảm bị kẹp, trước = 0 xử lý được', async () => {
  const repos = await mk({ docs: [{ metrics: { stars: 100 } }] });
  await scoreTopic('t1', { repos, config, now: NOW });
  const withStars = (n) => ({ ...repos, documents: { ...repos.documents, list: () => repos.documents.list().map((d) => ({ ...d, metrics: { stars: n } })) } });
  const twoDays = new Date(Date.parse(NOW) + 2 * 86_400_000).toISOString();
  const up = await scoreTopic('t1', { repos: withStars(200), config, now: twoDays });
  assert.equal(up.dataBasis.metricGrowth.rel, 1);
  const down = await scoreTopic('t1', { repos: withStars(10), config, now: new Date(Date.parse(NOW) + 4 * 86_400_000).toISOString() });
  assert.ok(down.dataBasis.metricGrowth.rel < 0);
  assert.ok(down.components.momentum >= 0);
  // trước = 0
  const r0 = await mk({ docs: [{ metrics: { stars: 0 } }] });
  await scoreTopic('t1', { repos: r0, config, now: NOW });
  const g = await scoreTopic('t1', { repos: { ...r0, documents: { ...r0.documents, list: () => r0.documents.list().map((d) => ({ ...d, metrics: { stars: 5 } })) } }, config, now: twoDays });
  assert.ok(Number.isFinite(g.dataBasis.metricGrowth.rel) && g.dataBasis.metricGrowth.rel > 0);
});

test('config: minSnapshotAgeHours mặc định 24', () => assert.equal(config.scoring.minSnapshotAgeHours, 24));

test('snapshot: không ghi trùng khi < 1h và chỉ số y hệt', async () => {
  const repos = await mk({ docs: [{ metrics: { stars: 100 } }] });
  await scoreTopic('t1', { repos, config, now: NOW });
  await scoreTopic('t1', { repos, config, now: new Date(Date.parse(NOW) + 600_000).toISOString() });
  assert.equal(repos.docMetrics.list().length, 1);
  await scoreTopic('t1', { repos, config, now: new Date(Date.parse(NOW) + 2 * 3600_000).toISOString() });
  assert.equal(repos.docMetrics.list().length, 2);
});

test('snapshot lỗi/NaN không làm hỏng chấm điểm, điểm ghi đúng một lần, cảnh báo vào JobRun', async () => {
  const repos = await mk({ docs: [{ metrics: { stars: 100 } }] });
  const nan = { ...repos, documents: { ...repos.documents, list: () => repos.documents.list().map((d) => ({ ...d, metrics: { stars: NaN, points: Infinity, forks: 3 } })) } };
  const r = await scoreTopic('t1', { repos: nan, config, now: NOW });
  assert.deepEqual(repos.docMetrics.list()[0].metrics, { forks: 3 }); // chỉ số không hữu hạn bị lọc
  assert.ok(r.id);
  const broken = { ...repos, docMetrics: { ...repos.docMetrics, append: async () => { throw new Error('đĩa đầy'); } } };
  const r2 = await scoreTopic('t1', { repos: broken, config, now: LATER });
  assert.equal(repos.scores.history('t1').length, 2); // đúng một dòng cho mỗi lần
  assert.ok(r2.id);
  const run = repos.runs.last('score');
  assert.match(run.stats.warnings[0], /snapshot.*đĩa đầy/);
  assert.equal(run.status, 'partial');
});

test('làm tròn: .x5 làm tròn lên, không lệ thuộc nhiễu dấu phẩy động', () => {
  assert.equal(computeScore({ ...ALL(0), viral: 3 }, W), 0.5); // 0.15*3 = 0.44999999999999996
  assert.equal(computeScore({ ...ALL(0), viral: 1 }, W), 0.2);
  assert.equal(computeScore({ ...ALL(0), momentum: 1, viral: 1, differentiation: 1 }, W), 0.5); // 0.25+0.15+0.1
  assert.ok(Object.is(computeScore(ALL(0), W), 0));
});

test('effective: điều chỉnh mới nhất theo THỨ TỰ GHI, kể cả đồng hồ lùi / trùng at', async () => {
  const repos = await mk({ docs: [{}, {}] });
  await scoreTopic('t1', { repos, config, now: NOW });
  await adjust('t1', { component: 'viral', value: 10, reason: 'a' }, { repos, now: '2026-12-12T05:00:00.000Z' });
  await adjust('t1', { component: 'viral', value: 77, reason: 'b' }, { repos, now: '2026-12-12T01:00:00.000Z' }); // at cũ hơn, ghi sau
  assert.equal(effective('t1', repos).viral, 77);
  await adjust('t1', { component: 'viral', value: 55, reason: 'c' }, { repos, now: '2026-12-12T01:00:00.000Z' }); // trùng at
  assert.equal(effective('t1', repos).viral, 55);
});

test('tài liệu đề ngày tương lai không đổi sources7d/30d', async () => {
  const a = await mk({ docs: [{}] });
  const b = await mk({ docs: [{}, { url: 'https://future.example/x', publishedAt: new Date(Date.parse(NOW) + 3 * 86_400_000).toISOString() }] });
  const ra = await scoreTopic('t1', { repos: a, config, now: NOW });
  const rb = await scoreTopic('t1', { repos: b, config, now: NOW });
  assert.equal(rb.dataBasis.sources7d, ra.dataBasis.sources7d);
  assert.equal(rb.dataBasis.sources30d, ra.dataBasis.sources30d);
});

test('registrableDomain: gộp subdomain, TLD nhiều phần', () => {
  assert.equal(registrableDomain('blog.x.com'), 'x.com');
  assert.equal(registrableDomain('x.com'), 'x.com');
  assert.equal(registrableDomain('news.bbc.co.uk'), 'bbc.co.uk');
  assert.equal(registrableDomain('a.b.vnexpress.com.vn'), 'vnexpress.com.vn');
  assert.equal(registrableDomain('localhost'), 'localhost');
});

test('blog.x.com và x.com là MỘT nguồn độc lập', async () => {
  const repos = await mk({ docs: [{ url: 'https://blog.x.com/a' }, { url: 'https://x.com/b' }, { url: 'https://www.news.x.com/c' }] });
  const r = await scoreTopic('t1', { repos, config, now: NOW });
  assert.equal(r.dataBasis.sources7d, 1);
});

test('B2A: nhận diện qua description, claim text, tiêu đề tài liệu evidence (nhóm không phải agent-economy)', async () => {
  const llm = fakeLlm(comp4({ business: { score: 95, rationale: 'Lớn.', evidenceIds: [] } }));
  const viaDesc = await mk({ topic: { description: 'Thị trường agent-to-agent commerce' }, docs: [{}, {}] });
  assert.equal((await scoreTopic('t1', { repos: viaDesc, config, llm, now: NOW })).components.business, 60);
  const viaClaim = await mk({ docs: [{}, {}] });
  await viaClaim.claims.add({ topicId: 't1', text: 'Agentic commerce sẽ phổ biến', kind: 'hypothesis', confidence: 'low', createdAt: NOW });
  assert.equal((await scoreTopic('t1', { repos: viaClaim, config, llm, now: NOW })).components.business, 60);
  const viaTitle = await mk({ docs: [{ title: 'x402 machine payments explained' }, {}] });
  const d0 = viaTitle.documents.list()[0];
  await viaTitle.claims.add({ topicId: 't1', text: 'Ghi chú', kind: 'opinion', confidence: 'low', createdAt: NOW, evidence: [{ documentId: d0.id, quote: 'machine payments' }] });
  assert.equal((await scoreTopic('t1', { repos: viaTitle, config, llm, now: NOW })).components.business, 60); // tiêu đề tài liệu evidence nhắc B2A; opinion không phải evidence mạnh
});

// ================= Fix round 2 =================
test('hasOverclaim hai lượt: mọi probe lách bị bắt', () => {
  const bad = ['chắc​chắn', 'chắc **chắn**', 'sure *to*', 'g u a r a n t e e d', 'c e r t a i n', '100 % chắc', 'chắc/chắn', 'chắc 100 %', 'chắc 100%', 'chắc `chắn`', 'sure~to', 'c.h.a.c c.h.a.n', 'ch­ắc chắn', 'W i t h o u t a d o u b t', 'chắc,chắn', 'chắc|chắn', 'd e f i n i t e l y'];
  for (const t of bad) assert.ok(hasOverclaim(t), JSON.stringify(t));
});

test('hasOverclaim: âm tính (uncertain/uncertainty/certainty/chắc/pleasure to/assure)', () => {
  for (const t of ['uncertain', 'uncertainty', 'certainty', 'Uncertainly', 'chắc', 'pleasure to meet', 'assure', 'ensure to', 'u n c e r t a i n', 'measure to', 'cần theo dõi thêm']) assert.ok(!hasOverclaim(t), t);
});

test('hasOverclaim: đầu vào thù địch 1MB chạy < 1s', () => {
  const inputs = ['chắc '.repeat(200_000), 'a'.repeat(1_000_000), ' '.repeat(1_000_000), 'sure-'.repeat(200_000), '​'.repeat(1_000_000), 'c e r t a i n '.repeat(70_000)];
  for (const x of inputs) {
    const ms = bestMs(() => hasOverclaim(x));
    assert.ok(ms < 1000, `chậm: ${ms}ms`);
  }
});

test('registrableDomain: IP giữ nguyên, thêm TLD nhiều phần', () => {
  assert.equal(registrableDomain('192.168.1.10'), '192.168.1.10');
  assert.equal(registrableDomain('[::1]'), '[::1]');
  assert.equal(registrableDomain('[2001:db8::1]'), '[2001:db8::1]');
  assert.equal(registrableDomain(new URL('http://[2001:db8::1]:8080/x').hostname), '[2001:db8::1]');
  for (const tld of ['com.mx', 'co.nz', 'com.tr', 'com.br', 'com.au', 'co.jp', 'co.kr', 'com.sg', 'com.hk', 'com.tw', 'co.in', 'com.ph', 'com.my', 'co.id', 'or.jp', 'ac.uk', 'gov.uk', 'org.uk']) {
    assert.equal(registrableDomain(`www.blog.site.${tld}`), `site.${tld}`, tld);
  }
});

test('C1: LLM lỗi -> scoreTopicDetailed báo llmFallback; LLM sạch giữ proposedBy llm', async () => {
  const { scoreTopicDetailed } = await import('../src/scoring/engine.mjs');
  const repos = await mk({ docs: [{}, {}] });
  const bad = { name: 'fake', async complete() { throw new Error('boom'); } };
  const d = await scoreTopicDetailed('t1', { repos, config, llm: bad, now: NOW });
  assert.equal(d.llmFallback, true); assert.equal(d.record.proposedBy, 'rule');
  assert.ok(d.record.notes.some((n) => n.startsWith('LLM lỗi')));
  const ok = await scoreTopicDetailed('t1', { repos, config, llm: fakeLlm(comp4({})), now: NOW });
  assert.equal(ok.llmFallback, false); assert.equal(ok.record.proposedBy, 'llm');
});
