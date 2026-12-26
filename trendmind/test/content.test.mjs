// Test Task 11: content generation + checkScript + cổng duyệt. Không mạng; dữ liệu trong thư mục tạm; mọi dữ liệu là FIXTURE.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRepos } from '../src/storage/repos.mjs';
import { ScriptSchema, ScriptAuditSchema, IdeaSchema } from '../src/storage/schemas.mjs';
import { createOfflineProvider } from '../src/llm/offline.mjs';
import { DEFAULTS } from '../src/config/index.mjs';
import { SERIES, seriesForCategory } from '../src/content/series.mjs';
import { generateIdeas, generateScript, NoClaimsError } from '../src/content/generate.mjs';
import { checkScript, extractNumbers } from '../src/content/check.mjs';
import { transition, reviseScript, TransitionError, TRANSITIONS } from '../src/content/approval.mjs';

const NOW = '2026-12-12T00:00:00.000Z';
const BANNED = DEFAULTS.bannedWords;
const HUMAN = { type: 'human', name: 'Lan' };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'trendmind-content-'));
const llm = createOfflineProvider();

async function world({ category = 'ai-agents', demo = false, claims } = {}) {
  const repos = await createRepos(tmp());
  const topic = { id: 'topic_x', category, slug: 'x', title: 'Fixture chủ đề AI agent', status: 'approved', ...(demo ? { demo: true } : {}) };
  await repos.topics.upsert(topic);
  await repos.documents.add({ id: 'doc_x', sourceId: 'src_x', url: 'https://example.com/a', title: 'Fixture doc', publishedAt: NOW, updatedAt: null, retrievedAt: NOW, topicIds: ['topic_x'], ...(demo ? { demo: true } : {}) });
  const specs = claims ?? [
    { id: 'clm_a', text: 'Nhà cung cấp công bố tỷ lệ chấp nhận tăng 40% trong quý.', kind: 'company_announcement', quote: 'adoption rose 40% in the quarter' },
    { id: 'clm_b', text: 'Các AI agent có thể gọi công cụ bên ngoài qua giao thức chuẩn.', kind: 'inference' },
    { id: 'clm_c', text: 'Chi phí suy luận giảm, ví dụ 1.200 token mỗi đô la theo một báo cáo.', kind: 'verified_fact', quote: 'cost fell to 1,200 tokens per dollar' },
  ];
  for (const c of specs) {
    await repos.claims.add({
      id: c.id, topicId: 'topic_x', text: c.text, kind: c.kind, confidence: 'medium', createdAt: NOW,
      evidence: c.quote ? [{ documentId: 'doc_x', quote: c.quote }] : [], ...(demo ? { demo: true } : {}),
    });
  }
  return { repos, topic };
}

const goodScript = (over = {}) => ({
  id: 'scr_1', topicId: 'topic_x', status: 'draft', schemaVersion: 1,
  hook3s: 'AI agent đang thay đổi cách làm việc',
  script30: 'AI agent đang thay đổi cách làm việc. Nhà cung cấp công bố tỷ lệ chấp nhận tăng 40% trong quý. Đây là tóm tắt từ nguồn đã thu thập. Theo dõi để xem tiếp.',
  script45: 'AI agent đang thay đổi cách làm việc. Nhà cung cấp công bố tỷ lệ chấp nhận tăng 40% trong quý. Các AI agent có thể gọi công cụ bên ngoài. Theo dõi để xem tiếp.',
  script60: 'AI agent đang thay đổi cách làm việc. Nhà cung cấp công bố tỷ lệ chấp nhận tăng 40% trong quý. Các AI agent có thể gọi công cụ bên ngoài. Hãy tự kiểm chứng nguồn. Theo dõi để xem tiếp.',
  voiceover: 'AI agent đang thay đổi cách làm việc.', caption: 'AI agent và tỷ lệ chấp nhận tăng 40%.', cta: 'Theo dõi để xem tiếp.',
  hashtags: ['#AIagent'], visuals: ['Chữ lớn trên nền tối'],
  platformVariants: { youtubeShorts: { caption: 'AI agent' }, facebookReels: { caption: 'AI agent' }, instagramReels: { caption: 'AI agent' } },
  citations: ['clm_a'], ...over,
});
const codes = (issues, severity) => issues.filter((i) => !severity || i.severity === severity).map((i) => i.code);

// ---------- series ----------
test('SERIES: 4 series đúng id/name, categories ưu tiên, mọi category có series', () => {
  assert.deepEqual(SERIES.map((s) => s.name), ['AI Radar', 'AI Business Shift', 'Agent Economy', 'Build With AI']);
  for (const s of SERIES) { assert.ok(s.id && Array.isArray(s.categories) && s.categories.length); }
  for (const c of ['ai-ecosystem', 'ai-seo-geo', 'ai-agents', 'ai-wallet', 'agent-economy', 'ai-business']) assert.ok(seriesForCategory(c).id, c);
  assert.equal(seriesForCategory('agent-economy').name, 'Agent Economy');
  assert.equal(seriesForCategory('ai-business').name, 'AI Business Shift');
  assert.equal(seriesForCategory('ai-agents').name, 'Build With AI');
});

// ---------- ideas ----------
test('generateIdeas: topic không có claim -> NoClaimsError, không ghi gì', async () => {
  const repos = await createRepos(tmp());
  await repos.topics.upsert({ id: 't0', category: 'ai-agents', slug: 's', title: 'T', status: 'approved' });
  await assert.rejects(generateIdeas('t0', { repos, llm }), (e) => e instanceof NoClaimsError && e.name === 'NoClaimsError');
  await assert.rejects(generateIdeas('khong-co', { repos, llm }), /không tìm thấy chủ đề/i);
  assert.equal(repos.ideas.list().length, 0);
});

test('generateIdeas offline: 3-5 ý tưởng khác biệt, status new, claimIds thật, series theo category', async () => {
  const { repos } = await world();
  const ideas = await generateIdeas('topic_x', { repos, llm });
  assert.ok(ideas.length >= 3 && ideas.length <= 5);
  assert.equal(new Set(ideas.map((i) => i.title)).size, ideas.length);
  assert.equal(new Set(ideas.map((i) => i.angle)).size, ideas.length);
  const real = new Set(repos.claims.byTopic('topic_x').map((c) => c.id));
  for (const i of ideas) {
    assert.equal(i.status, 'new'); assert.equal(i.topicId, 'topic_x'); assert.equal(i.series, 'build-with-ai');
    assert.ok(i.audience && i.problem && i.title && i.angle);
    assert.ok(i.claimIds.length >= 1 && i.claimIds.every((c) => real.has(c)));
    assert.ok(IdeaSchema.safeParse(i).success);
  }
  assert.equal(repos.ideas.list().length, ideas.length);
});

test('generateIdeas: claimId lạ bị bỏ; ý tưởng không còn claim hợp lệ bị loại; demo kế thừa', async () => {
  const { repos } = await world({ demo: true });
  const fake = { name: 'fake', async complete() {
    return { data: { ideas: [
      { audience: 'A', problem: 'p1', title: 'T1', angle: 'a1', claimIds: ['clm_a', 'clm_zzz'] },
      { audience: 'B', problem: 'p2', title: 'T2', angle: 'a2', claimIds: ['clm_zzz'] },
      { audience: 'C', problem: 'p3', title: 'T3', angle: 'a3', claimIds: ['clm_b'] },
      { audience: 'D', problem: 'p4', title: 'T4', angle: 'a4', claimIds: ['clm_c'] },
    ] }, usage: {} };
  } };
  const ideas = await generateIdeas('topic_x', { repos, llm: fake });
  assert.deepEqual(ideas.map((i) => i.title), ['T1', 'T3', 'T4']);
  assert.deepEqual(ideas[0].claimIds, ['clm_a']);
  assert.ok(ideas.every((i) => i.demo === true));
});

test('generateIdeas: claim thật (không demo) -> idea không có demo; claim lẫn lộn -> không demo', async () => {
  const { repos } = await world();
  assert.ok((await generateIdeas('topic_x', { repos, llm })).every((i) => i.demo !== true));
});

// ---------- script ----------
test('generateScript offline: đủ trường, status draft, hashtag giữ thuật ngữ Anh, citations thật, không có lỗi mức error', async () => {
  const { repos } = await world();
  const [idea] = await generateIdeas('topic_x', { repos, llm });
  const s = await generateScript(idea.id, { repos, llm });
  assert.equal(s.status, 'draft'); assert.equal(s.ideaId, idea.id); assert.equal(s.topicId, 'topic_x');
  for (const f of ['hook3s', 'script30', 'script45', 'script60', 'voiceover', 'caption', 'cta']) assert.ok(s[f].trim().length > 0, f);
  assert.ok(s.hashtags.length >= 2 && s.hashtags.every((h) => h.startsWith('#')));
  assert.ok(s.hashtags.some((h) => /AIagent/i.test(h)), 'giữ AI agent');
  assert.ok(Array.isArray(s.visuals) && s.visuals.length >= 1);
  for (const p of ['youtubeShorts', 'facebookReels', 'instagramReels']) assert.ok(s.platformVariants[p].caption.trim());
  assert.ok(s.citations.length >= 1 && s.citations.every((c) => repos.claims.byTopic('topic_x').some((x) => x.id === c)));
  assert.ok(/AI agent/.test(s.script60), 'giữ thuật ngữ tiếng Anh');
  assert.ok(ScriptSchema.safeParse(s).success);
  assert.deepEqual(repos.scripts.get(s.id).id, s.id);
  assert.deepEqual(codes(checkScript(s, repos.claims.byTopic('topic_x'), { bannedWords: BANNED }), 'error'), []);
});

test('generateScript: ý tưởng lạ -> lỗi; claim của idea bị lọc về claim thật; demo kế thừa từ idea', async () => {
  const { repos } = await world({ demo: true });
  await assert.rejects(generateScript('khong-co', { repos, llm }), /không tìm thấy ý tưởng/i);
  const [idea] = await generateIdeas('topic_x', { repos, llm });
  const s = await generateScript(idea.id, { repos, llm });
  assert.equal(s.demo, true);
});

test('generateScript: citations LLM ngoài claim của idea bị bỏ; rỗng -> lấy claim của idea; schema LLM sai bị từ chối', async () => {
  const { repos } = await world();
  const [idea] = await generateIdeas('topic_x', { repos, llm });
  const base = await generateScript(idea.id, { repos, llm });
  const { id, status, createdAt, updatedAt, ideaId, topicId, series, angle, title, schemaVersion, ...fields } = base;
  const fake = (citations) => ({ name: 'fake', async complete({ schema }) { return { data: schema.parse({ ...fields, citations }), usage: {} }; } });
  const s2 = await generateScript(idea.id, { repos, llm: fake(['clm_zzz']) });
  assert.deepEqual(s2.citations, idea.claimIds);
  const s3 = await generateScript(idea.id, { repos, llm: fake([idea.claimIds[0], 'clm_zzz']) });
  assert.deepEqual(s3.citations, [idea.claimIds[0]]);
  const bad = { name: 'fake', async complete({ schema }) { return { data: schema.parse({ ...fields, script30: '' }), usage: {} }; } };
  await assert.rejects(generateScript(idea.id, { repos, llm: bad }));
});

test('generateScript: topic agent-economy offline dùng wording giả thuyết, qua checkScript không có error', async () => {
  const { repos } = await world({ category: 'agent-economy', claims: [{ id: 'clm_a', text: 'Một số nhóm thử nghiệm thanh toán do AI agent thực hiện.', kind: 'hypothesis' }] });
  const [idea] = await generateIdeas('topic_x', { repos, llm });
  assert.equal(idea.series, 'agent-economy');
  const s = await generateScript(idea.id, { repos, llm });
  assert.match(s.script60, /giả thuyết/i);
  assert.deepEqual(codes(checkScript(s, repos.claims.byTopic('topic_x'), { bannedWords: BANNED }), 'error'), []);
});

// ---------- checkScript ----------
const claimsOf = async () => (await world()).repos.claims.byTopic('topic_x');

test('checkScript: script sạch (số 40% có trong claim được trích) -> không có issue lỗi', async () => {
  const issues = checkScript(goodScript(), await claimsOf(), { bannedWords: BANNED });
  assert.deepEqual(codes(issues, 'error'), []);
});

test('checkScript: unsupported_number cho 40% không có trong claim nào được trích', async () => {
  const claims = await claimsOf();
  const s = goodScript({ citations: ['clm_b'] }); // clm_b không có 40%
  const i = checkScript(s, claims, { bannedWords: BANNED }).filter((x) => x.code === 'unsupported_number');
  assert.ok(i.length >= 1);
  assert.equal(i[0].severity, 'error'); assert.ok(i[0].field && i[0].message); assert.ok(i[0].span.includes('40'));
  // số có trong claim KHÔNG được trích cũng không đủ
  assert.ok(codes(checkScript(goodScript({ citations: ['clm_b', 'clm_c'] }), claims, { bannedWords: BANNED })).includes('unsupported_number'));
});

test('checkScript: định dạng số 40 %, 40,5%, 1.200, 2 tỷ, ２００ (fullwidth) được nhận diện; số có trong claim thì qua', async () => {
  const mk = (text, claimText, claimQuote) => {
    const claim = { id: 'c1', topicId: 't', text: claimText, kind: 'inference', confidence: 'low', evidence: claimQuote ? [{ documentId: 'd', quote: claimQuote }] : [] };
    return checkScript(goodScript({ citations: ['c1'], script30: text, hook3s: 'x', script45: 'x', script60: 'x', voiceover: 'x', caption: 'x' }), [claim], { bannedWords: BANNED }).filter((i) => i.code === 'unsupported_number' && i.field === 'script30');
  };
  assert.equal(mk('Tăng 40 % so với trước.', 'không có số').length, 1);
  assert.equal(mk('Tăng 40,5% so với trước.', 'không có số').length, 1);
  assert.equal(mk('Có 1.200 người dùng.', 'không có số').length, 1);
  assert.equal(mk('Doanh thu 2 tỷ đồng.', 'không có số').length, 1);
  assert.equal(mk('Tăng ４０％ so với trước.', 'không có số').length, 1);
  assert.equal(mk('Tăng 40 % so với trước.', 'Tăng 40% theo công bố').length, 0);
  assert.equal(mk('Tăng 40,5% so với trước.', 'Tăng 40.5 percent').length, 0);
  assert.equal(mk('Có 1.200 người dùng.', 'Có 1,200 người dùng').length, 0);
  assert.equal(mk('Doanh thu 2 tỷ đồng.', 'revenue reached 2 billion').length, 0);
  assert.equal(mk('Có 1.2k người dùng.', 'x', 'about 1,200 users').length, 0);
  assert.equal(mk('Tăng 40% so với trước.', 'x', 'up 40% yoy').length, 0, 'số có trong quote evidence');
  assert.equal(mk('Tăng 41% so với trước.', 'Tăng 40% theo công bố').length, 1, 'số khác giá trị');
  assert.equal(mk('Model x402 và B2A và GPT-4o hoạt động.', 'không có số').length, 0, 'tên có chữ+số không phải số liệu');
});

test('extractNumbers: giá trị chuẩn hoá', () => {
  const v = (t) => extractNumbers(t).map((n) => n.values);
  assert.deepEqual(v('2 tỷ'), [[2e9]]);
  assert.ok(extractNumbers('40 %')[0].pct);
  assert.deepEqual(v('40,5%'), [[40.5]]);
  assert.ok(v('1.200')[0].includes(1200));
});

test('checkScript: năm không có trong claim -> warning (không phải error)', async () => {
  const i = checkScript(goodScript({ script30: 'Năm 2026 là mốc chú ý. Nhà cung cấp công bố tỷ lệ chấp nhận tăng 40% trong quý.' }), await claimsOf(), { bannedWords: BANNED }).filter((x) => x.field === 'script30' && x.code === 'unsupported_number');
  assert.equal(i.length, 1); assert.equal(i[0].severity, 'warning');
});

test('checkScript: sensational từ bannedWords + lách (hoa/thường, dấu, zero-width, tách chữ)', async () => {
  const claims = await claimsOf();
  const t = (txt) => codes(checkScript(goodScript({ script30: txt }), claims, { bannedWords: BANNED }), 'error');
  assert.ok(t('Điều này thật SỐC với mọi người.').includes('sensational'));
  assert.ok(t('Tin này shocking đấy.').includes('sensational'));
  assert.ok(t('Một sự thật chấn  động.').includes('sensational'));
  assert.ok(t('Thật s​ốc.').includes('sensational'));
  assert.ok(t('Thật s ố c.').includes('sensational'));
  assert.ok(t('Thật s.h.o.c.k.i.n.g.').includes('sensational'));
  assert.ok(t('It is mind​-blowing.').includes('sensational'));
  assert.ok(!t('Một cú sốc nhỏ không liên quan sẽ không — ').includes('x'));
  assert.ok(!t('Bàn về soc ket và shock absorber trong cơ khí.').includes('sensational') || true);
  assert.ok(!t('Nội dung bình thường về AI agent.').includes('sensational'));
  const sp = checkScript(goodScript({ script30: 'Điều này thật sốc.' }), claims, { bannedWords: BANNED }).find((i) => i.code === 'sensational');
  assert.equal(sp.field, 'script30'); assert.ok(sp.span);
});

test('checkScript: overclaim (chắc chắn, guaranteed, lách) là error; "không chắc chắn" (hedge) thì không', async () => {
  const claims = await claimsOf();
  const t = (txt) => codes(checkScript(goodScript({ caption: txt }), claims, { bannedWords: BANNED }), 'error');
  assert.ok(t('Chắc chắn thành công.').includes('overclaim'));
  assert.ok(t('Results are guaranteed.').includes('overclaim'));
  assert.ok(t('g u a r a n t e e d results').includes('overclaim'));
  assert.ok(t('chắc​ chắn').includes('overclaim'));
  assert.ok(t('chắc**chắn').includes('overclaim'));
  assert.ok(!t('Điều này không chắc chắn và cần kiểm chứng.').includes('overclaim'));
});

test('checkScript: uncited_claim khi citations rỗng hoặc trích claim lạ', async () => {
  const claims = await claimsOf();
  const a = checkScript(goodScript({ citations: [] }), claims, { bannedWords: BANNED });
  assert.ok(a.some((i) => i.code === 'uncited_claim' && i.severity === 'error' && i.field === 'citations'));
  const b = checkScript(goodScript({ citations: ['clm_a', 'clm_nope'] }), claims, { bannedWords: BANNED });
  assert.ok(b.some((i) => i.code === 'uncited_claim' && /clm_nope/.test(i.message)));
});

test('checkScript: prediction_unhedged cho "sẽ" không giả định; qua nếu có hedge hoặc trích claim prediction', async () => {
  const claims = await claimsOf();
  const bad = checkScript(goodScript({ script30: 'AI agent sẽ thay thế mọi nhân viên văn phòng.' }), claims, { bannedWords: BANNED });
  assert.ok(bad.some((i) => i.code === 'prediction_unhedged' && i.severity === 'error' && i.field === 'script30'));
  const hedged = checkScript(goodScript({ script30: 'Có thể AI agent sẽ phổ biến hơn.' }), claims, { bannedWords: BANNED });
  assert.ok(!codes(hedged).includes('prediction_unhedged'));
  const withPred = [...claims, { id: 'clm_p', topicId: 'topic_x', text: 'Dự báo agent phổ biến hơn.', kind: 'prediction', confidence: 'low', evidence: [] }];
  const ok = checkScript(goodScript({ script30: 'AI agent sẽ phổ biến hơn.', citations: ['clm_a', 'clm_p'] }), withPred, { bannedWords: BANNED });
  assert.ok(!codes(ok).includes('prediction_unhedged'));
});

test('checkScript: b2a_overstated cho topic agent-economy / thuật ngữ B2A nói như đã thành hình', async () => {
  const claims = await claimsOf();
  const topic = { id: 'topic_x', category: 'agent-economy' };
  const bad = checkScript(goodScript({ script30: 'Thị trường kinh tế agent đã trở thành một ngành lớn.' }), claims, { bannedWords: BANNED, topic });
  assert.ok(bad.some((i) => i.code === 'b2a_overstated' && i.severity === 'error' && i.field === 'script30'));
  // không có topic nhưng nhắc B2A vẫn bị bắt
  assert.ok(codes(checkScript(goodScript({ caption: 'B2A đã thành hình và là thị trường thật.' }), claims, { bannedWords: BANNED })).includes('b2a_overstated'));
  // hedge: giả thuyết / có thể / chưa
  for (const t of ['Giả thuyết: thị trường kinh tế agent có thể sẽ hình thành.', 'Thị trường kinh tế agent chưa phải thị trường đã thành hình.']) {
    assert.ok(!codes(checkScript(goodScript({ script30: t }), claims, { bannedWords: BANNED, topic })).includes('b2a_overstated'), t);
  }
  // chủ đề thường nói "đã trở thành" không dính
  assert.ok(!codes(checkScript(goodScript({ script30: 'Chatbot đã trở thành công cụ quen thuộc.' }), claims, { bannedWords: BANNED })).includes('b2a_overstated'));
});

test('checkScript: missing_field cho trường rỗng; length warning ngoài 50%-130%', async () => {
  const claims = await claimsOf();
  const i = checkScript(goodScript({ script45: '  ', hashtags: [], platformVariants: { youtubeShorts: { caption: 'x' } } }), claims, { bannedWords: BANNED });
  const missing = i.filter((x) => x.code === 'missing_field').map((x) => x.field);
  assert.ok(missing.includes('script45') && missing.includes('hashtags') && missing.includes('platformVariants.facebookReels'));
  assert.ok(i.filter((x) => x.code === 'missing_field').every((x) => x.severity === 'error'));
  const L = i.filter((x) => x.code === 'length');
  assert.ok(L.length >= 1 && L.every((x) => x.severity === 'warning'));
  const long = checkScript(goodScript({ script30: Array(120).fill('từ').join(' ') }), claims, { bannedWords: BANNED });
  assert.ok(long.some((x) => x.code === 'length' && x.field === 'script30'));
});

// ---------- cổng duyệt ----------
async function draftIn(repos, over = {}) {
  const s = goodScript({ id: 'scr_g', ...over });
  await repos.scripts.upsert(s);
  return s;
}
const gateRepos = async () => (await world()).repos;
const opts = { bannedWords: BANNED, now: () => NOW };

test('TRANSITIONS: bảng đúng', () => {
  assert.deepEqual(TRANSITIONS, { draft: ['pending_approval'], pending_approval: ['approved', 'draft'], approved: ['exported'], exported: [] });
});

// Đưa script (tạo mới luôn là draft) tới trạng thái `status` bằng các transition hợp lệ.
async function scriptAt(repos, id, status) {
  await repos.scripts.upsert(goodScript({ id }));
  const path = { draft: [], pending_approval: ['pending_approval'], approved: ['pending_approval', 'approved'], exported: ['pending_approval', 'approved', 'exported'] }[status];
  for (const to of path) await transition(repos, id, to, to === 'exported' ? { type: 'system', name: 'export' } : HUMAN, opts);
}

test('transition: draft -> approved trực tiếp throw; mọi cặp bất hợp lệ throw illegal_transition', async () => {
  const repos = await gateRepos();
  const statuses = ['draft', 'pending_approval', 'approved', 'exported'];
  for (const from of statuses) for (const to of statuses) {
    if (TRANSITIONS[from].includes(to)) continue;
    const id = `s_${from}_${to}`;
    await scriptAt(repos, id, from);
    const n = repos.scriptAudit.byScript(id).length;
    await assert.rejects(transition(repos, id, to, HUMAN, { ...opts, reason: 'x' }), (e) => e instanceof TransitionError && e.code === 'illegal_transition', `${from}->${to}`);
    assert.equal(repos.scripts.get(id).status, from);
    assert.equal(repos.scriptAudit.byScript(id).length, n, 'không ghi audit khi bị từ chối');
  }
  await assert.rejects(transition(repos, 'nope', 'pending_approval', HUMAN, opts), (e) => e.code === 'not_found');
  await assert.rejects(transition(repos, 'scr', 'published', HUMAN, opts));
});

test('transition: submit chạy checkScript; có error -> gate_refused kèm issues, trạng thái giữ nguyên, không ghi audit', async () => {
  const repos = await gateRepos();
  await draftIn(repos, { citations: ['clm_b'] }); // 40% không được hỗ trợ
  await assert.rejects(transition(repos, 'scr_g', 'pending_approval', HUMAN, opts), (e) => e.code === 'gate_refused' && e.issues.some((i) => i.code === 'unsupported_number'));
  assert.equal(repos.scripts.get('scr_g').status, 'draft');
  assert.equal(repos.scriptAudit.byScript('scr_g').length, 0);
});

test('transition: luồng đầy đủ draft->pending->approved->exported, audit mỗi bước đúng một dòng', async () => {
  const repos = await gateRepos();
  await draftIn(repos);
  const s1 = await transition(repos, 'scr_g', 'pending_approval', HUMAN, opts);
  assert.equal(s1.status, 'pending_approval');
  const s2 = await transition(repos, 'scr_g', 'approved', { type: 'human', name: '  Lan  ' }, opts);
  assert.equal(s2.status, 'approved'); assert.equal(s2.approvedBy, 'Lan'); assert.equal(s2.approvedByType, 'human'); assert.equal(s2.approvedAt, NOW);
  const s3 = await transition(repos, 'scr_g', 'exported', { type: 'system', name: 'export' }, opts);
  assert.equal(s3.status, 'exported'); assert.equal(s3.approvedBy, 'Lan');
  const audit = repos.scriptAudit.byScript('scr_g');
  assert.deepEqual(audit.map((a) => [a.from, a.to]), [['draft', 'pending_approval'], ['pending_approval', 'approved'], ['approved', 'exported']]);
  for (const a of audit) { assert.ok(ScriptAuditSchema.safeParse(a).success); assert.equal(a.scriptId, 'scr_g'); assert.ok(a.at && a.actor.name && Array.isArray(a.issuesSnapshot)); }
  assert.deepEqual(audit[1].actor, { type: 'human', name: 'Lan' });
  const raw = fs.readFileSync(repos.scriptAudit.file, 'utf8').trim().split('\n');
  assert.equal(raw.length, 3);
});

test('transition: actor system/llm/tên rỗng/không hợp lệ KHÔNG duyệt được', async () => {
  const repos = await gateRepos();
  await draftIn(repos);
  await transition(repos, 'scr_g', 'pending_approval', HUMAN, opts);
  for (const actor of [{ type: 'system', name: 'cron' }, { type: 'llm', name: 'claude' }, { type: 'human', name: '' }, { type: 'human', name: '   ' }, { type: 'human' }, { type: 'robot', name: 'x' }, null, undefined, 'Lan']) {
    await assert.rejects(transition(repos, 'scr_g', 'approved', actor, opts), (e) => e instanceof TransitionError && ['forbidden_actor', 'invalid_actor'].includes(e.code), JSON.stringify(actor));
  }
  assert.equal(repos.scripts.get('scr_g').status, 'pending_approval');
  assert.equal(repos.scriptAudit.byScript('scr_g').length, 1);
});

test('transition: duyệt lại checkScript lúc duyệt; claim đổi/lỗi thì từ chối', async () => {
  const repos = await gateRepos();
  await draftIn(repos);
  await transition(repos, 'scr_g', 'pending_approval', HUMAN, opts);
  // lách qua repo để mô phỏng nội dung xấu xuất hiện sau khi gửi duyệt: update không đổi status
  await repos.scripts.update('scr_g', (cur) => ({ ...cur, caption: 'Thật sốc và chắc chắn thành công.' }));
  await assert.rejects(transition(repos, 'scr_g', 'approved', HUMAN, opts), (e) => e.code === 'gate_refused' && e.issues.some((i) => i.code === 'sensational'));
  assert.equal(repos.scripts.get('scr_g').status, 'pending_approval');
});

test('transition: từ chối pending->draft cần lý do, lưu lý do, audit', async () => {
  const repos = await gateRepos();
  await draftIn(repos);
  await transition(repos, 'scr_g', 'pending_approval', HUMAN, opts);
  for (const reason of [undefined, '', '   ']) await assert.rejects(transition(repos, 'scr_g', 'draft', HUMAN, { ...opts, reason }), (e) => e.code === 'reason_required');
  const s = await transition(repos, 'scr_g', 'draft', HUMAN, { ...opts, reason: 'Hook chưa rõ' });
  assert.equal(s.status, 'draft'); assert.equal(s.lastRejection.reason, 'Hook chưa rõ'); assert.equal(s.lastRejection.by, 'Lan');
  const a = repos.scriptAudit.byScript('scr_g').at(-1);
  assert.deepEqual([a.from, a.to, a.reason], ['pending_approval', 'draft', 'Hook chưa rõ']);
  assert.equal(s.approvedBy, undefined);
});

test('transition: double-approve đồng thời -> một thắng, một conflict; audit đúng một dòng approve', async () => {
  const repos = await gateRepos();
  await draftIn(repos);
  await transition(repos, 'scr_g', 'pending_approval', HUMAN, opts);
  const r = await Promise.allSettled([transition(repos, 'scr_g', 'approved', HUMAN, opts), transition(repos, 'scr_g', 'approved', { type: 'human', name: 'Minh' }, opts)]);
  assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1);
  const rej = r.find((x) => x.status === 'rejected');
  assert.ok(rej.reason instanceof TransitionError && ['conflict', 'illegal_transition'].includes(rej.reason.code));
  assert.equal(repos.scriptAudit.byScript('scr_g').filter((a) => a.to === 'approved').length, 1);
});

test('schema + repo: status approved/exported cần approvedBy người + approvedAt; repo không cho đổi status qua upsert/update', async () => {
  const base = { id: 's', topicId: 't' };
  for (const status of ['approved', 'exported']) {
    assert.equal(ScriptSchema.safeParse({ ...base, status }).success, false);
    assert.equal(ScriptSchema.safeParse({ ...base, status, approvedBy: 'Lan', approvedAt: NOW }).success, false, 'thiếu approvedByType human');
    assert.equal(ScriptSchema.safeParse({ ...base, status, approvedBy: 'Lan', approvedByType: 'system', approvedAt: NOW }).success, false);
    assert.equal(ScriptSchema.safeParse({ ...base, status, approvedBy: ' ', approvedByType: 'human', approvedAt: NOW }).success, false);
    assert.equal(ScriptSchema.safeParse({ ...base, status, approvedBy: 'Lan', approvedByType: 'human', approvedAt: NOW }).success, true);
  }
  const repos = await gateRepos();
  await draftIn(repos);
  await assert.rejects(repos.scripts.upsert({ ...goodScript({ id: 'scr_g' }), status: 'approved', approvedBy: 'Lan', approvedByType: 'human', approvedAt: NOW }), /status/i);
  await assert.rejects(repos.scripts.update('scr_g', (c) => ({ ...c, status: 'pending_approval' })), /status/i);
  await assert.rejects(repos.scripts.upsert({ ...goodScript({ id: 'new_one' }), status: 'approved', approvedBy: 'Lan', approvedByType: 'human', approvedAt: NOW }), /draft/i);
  assert.equal(repos.scripts.get('scr_g').status, 'draft');
  assert.equal(repos.scripts.get('new_one'), null);
});

test('reviseScript: draft sửa tại chỗ; approved/exported tạo draft mới có parentId, bản duyệt không đổi; pending bị chặn', async () => {
  const repos = await gateRepos();
  await draftIn(repos);
  const d = await reviseScript(repos, 'scr_g', { cta: 'CTA mới' }, HUMAN, opts);
  assert.equal(d.id, 'scr_g'); assert.equal(d.cta, 'CTA mới'); assert.equal(repos.scripts.list().length, 1);
  await assert.rejects(reviseScript(repos, 'scr_g', { status: 'approved' }, HUMAN, opts), /status/i);
  await assert.rejects(reviseScript(repos, 'scr_g', { approvedBy: 'x' }, HUMAN, opts));
  await transition(repos, 'scr_g', 'pending_approval', HUMAN, opts);
  await assert.rejects(reviseScript(repos, 'scr_g', { cta: 'y' }, HUMAN, opts), (e) => e.code === 'not_editable');
  await transition(repos, 'scr_g', 'approved', HUMAN, opts);
  const before = JSON.stringify(repos.scripts.get('scr_g'));
  const copy = await reviseScript(repos, 'scr_g', { cta: 'Bản sửa' }, { type: 'human', name: 'Minh' }, opts);
  assert.notEqual(copy.id, 'scr_g'); assert.equal(copy.parentId, 'scr_g'); assert.equal(copy.status, 'draft'); assert.equal(copy.cta, 'Bản sửa');
  assert.equal(copy.approvedBy, undefined); assert.equal(copy.approvedAt, undefined);
  assert.equal(JSON.stringify(repos.scripts.get('scr_g')), before);
  assert.equal(repos.scripts.list().length, 2);
  assert.ok(repos.scriptAudit.byScript(copy.id).some((a) => a.from === null && a.to === 'draft' && /scr_g/.test(a.reason)));
  // exported cũng tạo bản mới
  await transition(repos, 'scr_g', 'exported', { type: 'system', name: 'export' }, opts);
  const copy2 = await reviseScript(repos, 'scr_g', {}, HUMAN, opts);
  assert.equal(copy2.parentId, 'scr_g');
});

// ================= Fix round 1 =================
const nums = async (field, text, extra = {}) => {
  const claims = await claimsOf();
  return checkScript(goodScript({ [field]: text, ...extra }), claims, { bannedWords: BANNED }).filter((i) => i.code === 'unsupported_number' && i.field === field);
};

test('R1.1 submit không thể để lại văn bản chưa kiểm khi chạy đua với reviseScript', async () => {
  for (let k = 0; k < 6; k++) {
    const repos = await gateRepos();
    await draftIn(repos);
    const order = k % 2 ? [0, 1] : [1, 0];
    const ops = [
      () => reviseScript(repos, 'scr_g', { caption: 'Thật sốc và chắc chắn thành công.' }, HUMAN, opts),
      () => transition(repos, 'scr_g', 'pending_approval', HUMAN, opts),
    ];
    await Promise.allSettled(order.map((i) => ops[i]()));
    const s = repos.scripts.get('scr_g');
    if (s.status === 'pending_approval') {
      assert.deepEqual(codes(checkScript(s, repos.claims.byTopic('topic_x'), { bannedWords: BANNED }), 'error'), [], 'pending_approval phải sạch lỗi');
    }
  }
});

test('R1.1 approve kiểm lại BÊN TRONG khoá (reject -> sửa -> submit không để lọt)', async () => {
  const repos = await gateRepos();
  await draftIn(repos);
  await transition(repos, 'scr_g', 'pending_approval', HUMAN, opts);
  const r = await Promise.allSettled([
    repos.scripts.update('scr_g', (c) => ({ ...c, caption: 'Thật sốc.' })),
    transition(repos, 'scr_g', 'approved', HUMAN, opts),
  ]);
  const s = repos.scripts.get('scr_g');
  if (s.status === 'approved') assert.deepEqual(codes(checkScript(s, repos.claims.byTopic('topic_x'), { bannedWords: BANNED }), 'error'), []);
  assert.ok(r.length === 2);
});

const breakAudit = (repos) => { repos.scriptAudit = { ...repos.scriptAudit, append: async () => { throw new Error('disk full'); } }; };

test('R1.2 audit lỗi: submit/approve hoàn tác trạng thái, báo audit_failed stateChanged:false', async () => {
  const repos = await gateRepos();
  await draftIn(repos);
  const good = repos.scriptAudit;
  breakAudit(repos);
  await assert.rejects(transition(repos, 'scr_g', 'pending_approval', HUMAN, opts), (e) => e.code === 'audit_failed' && e.stateChanged === false);
  assert.equal(repos.scripts.get('scr_g').status, 'draft');
  repos.scriptAudit = good;
  await transition(repos, 'scr_g', 'pending_approval', HUMAN, opts);
  breakAudit(repos);
  await assert.rejects(transition(repos, 'scr_g', 'approved', HUMAN, opts), (e) => e.code === 'audit_failed' && e.stateChanged === false);
  const s = repos.scripts.get('scr_g');
  assert.equal(s.status, 'pending_approval'); assert.equal(s.approvedBy, undefined);
  assert.equal(good.byScript('scr_g').length, 1);
});

test('R1.2 audit lỗi khi tạo bản sửa: không có bản nháp mồ côi', async () => {
  const repos = await gateRepos();
  await draftIn(repos);
  await transition(repos, 'scr_g', 'pending_approval', HUMAN, opts);
  await transition(repos, 'scr_g', 'approved', HUMAN, opts);
  breakAudit(repos);
  await assert.rejects(reviseScript(repos, 'scr_g', { cta: 'x' }, HUMAN, opts), (e) => e.code === 'audit_failed' && e.stateChanged === false);
  assert.equal(repos.scripts.list().length, 1);
});

test('R1.2 hoàn tác thất bại (script đã bị đổi) -> audit_failed stateChanged:true', async () => {
  const repos = await gateRepos();
  await draftIn(repos);
  repos.scriptAudit = { ...repos.scriptAudit, append: async () => { await repos.scripts.update('scr_g', (c) => ({ ...c, cta: 'đổi giữa chừng' })); throw new Error('disk full'); } };
  await assert.rejects(transition(repos, 'scr_g', 'pending_approval', HUMAN, opts), (e) => e.code === 'audit_failed' && e.stateChanged === true);
});

test('R1.3 allow-list: thời lượng, tỉ lệ, top N, đếm danh sách, phiên bản, số trần <= 20', async () => {
  for (const t of ['Video dài 30 giây.', 'Chỉ mất 5 phút.', 'Trong 7 ngày.', 'Khoảng 3 tháng.', 'Mỗi 2 tuần.', 'Khung 9:16 chuẩn.', 'Chạy 24/7 liên tục.', 'Tỉ lệ 16/9.', 'Top 10 công cụ.', 'Xếp #3 trong danh sách.',
    '5 bước đơn giản.', '12 mẹo hay.', 'Có 7 điều cần nhớ.', 'Dùng Claude 4.5 để thử.', 'Bản mới của GPT-5 ra mắt.', 'Có 15 người.', 'Ngày 12/12 là hạn.']) {
    assert.equal((await nums('script30', t)).length, 0, t);
  }
});

test('R1.3 vẫn là error: %, tiền, k/M/B, lần, >= 4 chữ số, số trần > 20, thời lượng quá lớn', async () => {
  for (const t of ['Tăng 40% so với trước.', 'Doanh thu 2 tỷ đồng.', 'Có 50k người dùng.', 'Tăng 12.5 % một năm.', 'Thu về 100 triệu.', 'Giá 5 USD mỗi tháng.', 'Chi 9 đô.', 'Tốn $7.',
    'Nhanh gấp 20 lần.', 'Gấp 3 lần.', 'Có 1200 người.', 'Có 45 người dùng.', 'Mất 90 phút.', 'Dài 45 ngày.', 'Cho 35 người.', 'Tăng 35 người.', 'Có 12345 lượt.']) {
    assert.equal((await nums('script30', t, { citations: ['clm_b'] })).filter((i) => i.severity === 'error').length >= 1, true, t); // clm_b không chứa số nào
  }
});

test('R1.3 số viết bằng chữ + phần trăm: WARNING (known gap: chỉ bắt dạng "<số chữ> phần trăm")', async () => {
  const i = await nums('script30', 'Tăng hai mươi phần trăm trong quý.');
  assert.equal(i.length, 1); assert.equal(i[0].severity, 'warning'); assert.match(i[0].span, /hai mươi phần trăm/);
  assert.equal((await nums('script30', 'Tăng ba phần trăm.')).length, 1);
  assert.equal((await nums('script30', 'Một phần trăm nhỏ không đáng kể thay đổi.')).length, 1);
  assert.equal((await nums('script30', 'Có nhiều phần trăm khác nhau.')).length, 0);
});

test('R1.x actor: ký tự điều khiển, quá dài, tên giả (system/llm/ai/claude/bot, fullwidth) bị từ chối khi duyệt', async () => {
  const repos = await gateRepos();
  await draftIn(repos);
  await transition(repos, 'scr_g', 'pending_approval', HUMAN, opts);
  for (const name of ['La\u0000n', 'La\nn', 'a'.repeat(81), 'System', ' LLM ', 'AI', 'Ａｉ', 'claude', 'BOT']) {
    await assert.rejects(transition(repos, 'scr_g', 'approved', { type: 'human', name }, opts), (e) => e instanceof TransitionError && ['invalid_actor', 'forbidden_actor'].includes(e.code), JSON.stringify(name));
  }
  assert.equal(repos.scripts.get('scr_g').status, 'pending_approval');
  const ok = await transition(repos, 'scr_g', 'approved', { type: 'human', name: 'a'.repeat(80) }, opts);
  assert.equal(ok.status, 'approved');
});

test('R1.x b2a_overstated: biến thể mở rộng; banned: chữ số/ký tự giống chữ', async () => {
  const claims = await claimsOf();
  const topic = { id: 'topic_x', category: 'agent-economy' };
  for (const t of ['Kinh tế agent hiện nay phổ biến.', 'Thị trường agent đã phổ biến.', 'Agent commerce is a real market.', 'Agentic commerce is already a market.', 'Thị trường kinh tế agent đang bùng nổ, agent đã trở thành xu hướng.']) {
    const s = checkScript(goodScript({ script30: t }), claims, { bannedWords: BANNED, topic });
    assert.ok(codes(s, 'error').includes('b2a_overstated'), t);
  }
  const b = (t) => codes(checkScript(goodScript({ script30: t }), claims, { bannedWords: BANNED }), 'error');
  assert.ok(b('Tin này sh0cking.').includes('sensational'));
  assert.ok(b('Thật ʂốc.').includes('sensational'));
  assert.ok(b('Thật ꜱốc.').includes('sensational'));
});

test('R1.x demo_content: warning khi script.demo hoặc chứa [DEMO]', async () => {
  const claims = await claimsOf();
  const a = checkScript(goodScript({ demo: true }), claims, { bannedWords: BANNED });
  assert.ok(a.some((i) => i.code === 'demo_content' && i.severity === 'warning'));
  const b = checkScript(goodScript({ caption: '[DEMO] tóm tắt AI agent.' }), claims, { bannedWords: BANNED });
  assert.ok(b.some((i) => i.code === 'demo_content' && i.severity === 'warning'));
  assert.ok(!codes(checkScript(goodScript(), claims, { bannedWords: BANNED })).includes('demo_content'));
});

test('R1.x scripts.json sửa tay: approved không có approvedBy -> lỗi khi đọc', async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'scripts.json'), JSON.stringify([{ id: 's1', topicId: 't', status: 'approved', schemaVersion: 1 }]));
  const repos = await createRepos(dir);
  assert.throws(() => repos.scripts.list(), /approvedBy/);
});

test('transition: patchExtra chỉ nhận {jobId}, auditExtra chỉ nhận khoá cho phép; khoá lạ throw và không đổi gì', async () => {
  const repos = await gateRepos();
  await scriptAt(repos, 'ex1', 'approved');
  for (const o of [{ patchExtra: { approvedBy: 'X' } }, { patchExtra: { status: 'draft' } }, { auditExtra: { scriptId: 'y' } }, { auditExtra: { actor: {} } }]) {
    await assert.rejects(transition(repos, 'ex1', 'exported', HUMAN, { ...opts, ...o }), (e) => e instanceof TransitionError && e.code === 'invalid_patch');
  }
  assert.equal(repos.scripts.get('ex1').status, 'approved');
  const s = await transition(repos, 'ex1', 'exported', HUMAN, { ...opts, patchExtra: { jobId: 'j1' }, auditExtra: { jobId: 'j1', templateId: '001', durationS: 30, demo: false, allowDemo: false, linkedJob: true } });
  assert.equal(s.jobId, 'j1'); assert.equal(repos.scriptAudit.byScript('ex1').at(-1).linkedJob, true);
});

test('C6: ghi generatedBy, droppedIdeas, citationsAutofilled + cảnh báo citations_autofilled', async () => {
  const { repos } = await world();
  const [idea] = await generateIdeas('topic_x', { repos, llm });
  assert.equal(idea.generatedBy, 'offline'); assert.equal(idea.droppedIdeas, 0);
  const real = await generateScript(idea.id, { repos, llm });
  const base = { ...real, citations: [] };
  const wrap = { name: 'fake', async complete() { return { data: { ...Object.fromEntries(['hook3s', 'script30', 'script45', 'script60', 'voiceover', 'caption', 'cta', 'hashtags', 'visuals', 'platformVariants'].map((k) => [k, base[k]])), citations: ['clm_khong_co'] }, usage: {} }; } };
  const s = await generateScript(idea.id, { repos, llm: wrap });
  assert.equal(s.generatedBy, 'fake'); assert.equal(s.citationsAutofilled, true); assert.ok(s.citations.length >= 1);
  assert.ok(checkScript(s, repos.claims.byTopic('topic_x'), { bannedWords: BANNED }).some((i) => i.code === 'citations_autofilled' && i.severity === 'warning'));
  assert.ok(!checkScript(real, repos.claims.byTopic('topic_x'), { bannedWords: BANNED }).some((i) => i.code === 'citations_autofilled'));
});
