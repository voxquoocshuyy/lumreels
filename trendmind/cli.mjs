#!/usr/bin/env node
// TRENDMIND CLI: `help`, `seed`, `serve` đã hoạt động; các lệnh khác sẽ được thêm ở các task sau.
import { loadConfig, resolveConfigPath } from './src/config/index.mjs';
import { createRepos } from './src/storage/repos.mjs';
import { loadSeed } from './src/seed.mjs';
import { loadRealSeed } from './src/seed-real.mjs';
import { startServer } from './src/server/server.mjs';
import { createHttp } from './src/util/http.mjs';
import { runCollector } from './src/collectors/base.mjs';
import { loadCatalog, syncCatalog, buildCollectors, verifySource, addSource, reliabilityScore } from './src/collectors/catalog.mjs';
import { createProvider } from './src/llm/index.mjs';
import { WORKFLOWS, runWorkflow } from './src/research/index.mjs';
import { scoreTopicDetailed, scoreAll } from './src/scoring/engine.mjs';
import { generateIdeas, generateScript, NoClaimsError } from './src/content/generate.mjs';
import { checkScript } from './src/content/check.mjs';
import { approveTopic, TransitionError } from './src/content/approval.mjs';
import { exportToLumreels, releaseExportReservation, linkExportedJob, manualPostingInfo, loadLumreels, ExportError } from './src/content/export-lumreels.mjs';
import { importMetricsCsv } from './src/performance/import.mjs';
import { CsvLimitError, MAX_CSV_BYTES } from './src/performance/csv.mjs';
import { JOBS, runJob, UnknownJobError } from './src/automation/jobs.mjs';
import { runDue, lastRunAt, nextFire } from './src/automation/schedule.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
const COMMANDS = [
  ['help', 'Hiện danh sách lệnh'],
  ['serve', 'Chạy server giao diện (127.0.0.1)'],
  ['seed', 'Nạp catalog nguồn và dữ liệu demo (gắn nhãn demo); seed --real: nạp bộ báo cáo/kịch bản MẪU từ nguồn thật (sample, chưa duyệt)'],
  ['collect', 'Thu thập dữ liệu từ các nguồn'],
  ['research', 'Chạy nghiên cứu / phân tích chủ đề'],
  ['score', 'Chấm điểm xu hướng (score [topicId]; bỏ trống = mọi chủ đề approved/proposed)'],
  ['content', 'Sinh nội dung (content ideas <topicId> | content script <ideaId>); script luôn ở trạng thái nháp, chờ người duyệt'],
  ['export', 'Xuất script đã duyệt sang LumReels (export <scriptId> --template <id> --duration <30|45|60> --by <tên> [--allow-demo]; --release-orphan / --link-job để gỡ reservation mồ côi); chỉ tạo job, không đăng'],
  ['metrics', 'Nhập chỉ số hiệu suất video (metrics import <file.csv>; thoát mã khác 0 nếu có dòng lỗi)'],
  ['publications', 'Liệt kê bài đã đăng (do người đăng thủ công; ghi nhận bài đăng trong giao diện)'],
  ['run', `Chạy một job ngay, bỏ qua lịch (run <${JOBS.join('|')}>); mã thoát 1 nếu job có status error (partial vẫn là 0)`],
  ['run-due', 'Chạy các job bật và đến hạn theo lịch (gọi từ cron/launchd; khoá chống chạy chồng); mã thoát 1 nếu có job status error (partial vẫn là 0)'],
  ['schedule', 'schedule list: xem cron, trạng thái bật, lần chạy gần nhất, lần chạy kế tiếp'],
  ['topic', 'Chủ đề (topic list | topic approve <topicId> --by <tên>): người duyệt chủ đề trước khi research-weekly/ideas xử lý'],
  ['source', 'Quản lý nguồn dữ liệu (list/add/verify/sync)'],
];

function help() {
  const w = Math.max(...COMMANDS.map(([c]) => c.length));
  console.log('TRENDMIND - nghiên cứu xu hướng AI -> kịch bản video ngắn\n\nDùng: node trendmind/cli.mjs <lệnh>\n');
  for (const [c, d] of COMMANDS) console.log(`  ${c.padEnd(w + 2)}${d}`);
}

async function seed(args = []) {
  const { values } = parseArgs({ args, options: { real: { type: 'boolean' } }, allowPositionals: false });
  const config = loadConfig();
  const repos = await createRepos(config.dataDir);
  if (values.real) {
    const a = await loadRealSeed(repos);
    console.log(`Đã nạp bộ MẪU thật (sample, chưa được người duyệt) vào ${config.dataDir}: +${a.sources} nguồn, +${a.topics} chủ đề, +${a.documents} tài liệu, +${a.claims} claim, +${a.ideas} ý tưởng, +${a.scripts} script (draft)`);
    const have = ['ai-ecosystem', 'ai-seo-geo', 'ai-agents', 'ai-wallet', 'agent-economy', 'ai-business'].every((c) => { try { return fs.readdirSync(path.join(config.knowledgeDir, c)).some((n) => n.endsWith('.md')); } catch { return false; } });
    console.log(have ? `Thư viện đọc báo cáo (.md) từ knowledgeDir = ${config.knowledgeDir} (mặc định là trendmind/knowledge của repo).` : `CẢNH BÁO: knowledgeDir (${config.knowledgeDir}) chưa có đủ báo cáo mẫu; Thư viện/chi tiết chủ đề sẽ không hiện báo cáo. Đặt knowledgeDir về trendmind/knowledge của repo (mặc định) hoặc sao chép các file .md/.json vào đó.`);
    return;
  }
  const added = await loadSeed(repos);
  const c = await syncCatalog(repos, loadCatalog());
  console.log(`Đã đồng bộ catalog nguồn: +${c.added} mới, ${c.updated} cập nhật`);
  console.log(`Đã nạp seed demo vào ${config.dataDir}: +${added.sources} nguồn, +${added.topics} chủ đề, +${added.documents} tài liệu, +${added.claims} claim`);
}

async function serve() {
  const { config, repos } = await openRepos();
  const { provider, warnings } = await createProvider(config);
  for (const w of warnings) console.warn(`Cảnh báo LLM: ${w}`);
  const { url } = await startServer({ repos, config, knowledgeDir: config.knowledgeDir, llm: provider, llmWarnings: warnings, configPath: resolveConfigPath() });
  console.log(`TRENDMIND chạy tại ${url} (Ctrl+C để dừng)`);
}

// Mở repos và đồng bộ catalog (idempotent, không ghi đè chỉnh sửa của người dùng).
async function openRepos() {
  const config = loadConfig();
  const repos = await createRepos(config.dataDir);
  const sync = await syncCatalog(repos, loadCatalog());
  return { config, repos, sync };
}

async function collect(args) {
  const { values } = parseArgs({ args, options: { source: { type: 'string' } }, allowPositionals: false });
  const { config, repos } = await openRepos();
  const http = createHttp();
  let cols = buildCollectors(repos, config, http);
  if (values.source) {
    cols = cols.filter((c) => c.id === values.source);
    if (!cols.length) throw new Error(`Nguồn "${values.source}" không có, chưa bật hoặc chưa xác minh`);
  }
  if (!cols.length) { console.log('Không có nguồn nào được bật và đã xác minh.'); return; }
  let failed = 0;
  for (const c of cols) { // tuần tự
    const r = await runCollector(c, { repos, http });
    if (r.error) failed++;
    console.log(`${c.id}: lấy ${r.fetched}, thêm ${r.added}, trùng ${r.duplicates}, bỏ qua ${r.skipped}${r.error ? `, LỖI: ${r.error}` : ''}`);
  }
  if (failed) process.exitCode = 1;
}

async function research(args) {
  const [workflow, topicId] = args;
  if (!WORKFLOWS.includes(workflow) || (workflow !== 'discover' && !topicId)) throw new Error(`Dùng: research <${WORKFLOWS.join('|')}> <topicId> (discover không cần topicId)`);
  const { config, repos } = await openRepos();
  if (workflow !== 'discover' && !repos.topics.get(topicId)) throw new Error(`Không tìm thấy chủ đề: ${topicId}`);
  const { provider, warnings } = await createProvider(config);
  for (const w of warnings) console.warn(`Cảnh báo LLM: ${w}`);
  const r = await runWorkflow(workflow, { topicId, repos, llm: provider, config, knowledgeDir: config.knowledgeDir });
  console.log(`research:${workflow} [${r.provider}] trạng thái ${r.status}: nhận ${r.accepted}, từ chối ${r.rejected}, trùng ${r.skipped}`);
  for (const x of r.rejections) console.log(`  - từ chối (${x.reason}): ${x.text}`);
  for (const t of r.topics ?? []) console.log(`  + chủ đề đề xuất ${t.id} (${t.category}): ${t.title}`);
  if (r.docPath) console.log(`Tài liệu: ${r.docPath}`);
  console.log(`Token: vào ${r.usage.inTokens ?? '?'}, ra ${r.usage.outTokens ?? '?'}, chi phí ${r.usage.costUsd ?? '?'}`);
  if (r.docError) console.error(`LỖI ghi tài liệu: ${r.docError}`);
  if (r.persisted === false) console.error('CẢNH BÁO: không ghi được lịch sử lần chạy (runs.jsonl).');
  if (r.error) { console.error(`LỖI: ${r.error}`); process.exitCode = 1; }
}

async function score(args) {
  const [topicId] = args;
  const { config, repos } = await openRepos();
  if (topicId && !repos.topics.get(topicId)) throw new Error(`Không tìm thấy chủ đề: ${topicId}`);
  const { provider, warnings } = await createProvider(config);
  for (const w of warnings) console.warn(`Cảnh báo LLM: ${w}`);
  const line = (r) => `${r.topicId}: ${r.total} (${r.bucket}, tin cậy ${r.confidence}, ${r.proposedBy})${r.demo ? ' [DEMO]' : ''}`;
  const warn = (xs) => { for (const w of xs) console.warn(`  cảnh báo: ${w}`); };
  if (topicId) {
    const d = await scoreTopicDetailed(topicId, { repos, config, llm: provider });
    console.log(line(d.record)); warn(d.warnings);
    if (d.llmFallback) console.warn('  CẢNH BÁO: LLM lỗi, điểm này dùng luật offline (xem notes của điểm).');
    return;
  }
  const r = await scoreAll({ repos, config, llm: provider });
  for (const x of r.scored) console.log(line(x));
  for (const x of r.skipped) console.log(`bỏ qua ${x.topicId}: ${x.reason}`);
  for (const x of r.failed) console.error(`LỖI ${x.topicId}: ${x.error}`);
  warn(r.warnings);
  console.log(`Đã chấm ${r.scored.length}, bỏ qua ${r.skipped.length}, lỗi ${r.failed.length}, LLM lùi về luật ${r.llmFallbacks}`);
  if (r.failed.length) process.exitCode = 1;
}

async function content(args) {
  const [sub, id] = args;
  if (!['ideas', 'script'].includes(sub) || !id) throw new Error('Dùng: content ideas <topicId> | content script <ideaId>');
  const { config, repos } = await openRepos();
  const { provider, warnings } = await createProvider(config);
  for (const w of warnings) console.warn(`Cảnh báo LLM: ${w}`);
  try {
    if (sub === 'ideas') {
      const ideas = await generateIdeas(id, { repos, llm: provider, bannedWords: config.bannedWords });
      console.log(`Đã tạo ${ideas.length} ý tưởng [${provider.name}]:`);
      for (const i of ideas) console.log(`  ${i.id} (${i.series}) ${i.title}${i.demo ? ' [DEMO]' : ''}\n    đối tượng: ${i.audience}; góc: ${i.angle}`);
    } else {
      const s = await generateScript(id, { repos, llm: provider, bannedWords: config.bannedWords });
      const issues = checkScript(s, repos.claims.byTopic(s.topicId), { bannedWords: config.bannedWords, topic: repos.topics.get(s.topicId) ?? undefined });
      console.log(`Đã tạo script ${s.id} [${provider.name}], trạng thái ${s.status}${s.demo ? ' [DEMO]' : ''}. Cần người duyệt trong giao diện trước khi xuất.`);
      for (const i of issues) console.log(`  ${i.severity === 'error' ? 'LỖI' : 'cảnh báo'} ${i.code} (${i.field}): ${i.message}`);
      if (issues.some((i) => i.severity === 'error')) console.log('Script còn lỗi mức error: sửa trong giao diện trước khi gửi duyệt.');
    }
  } catch (e) {
    if (e instanceof NoClaimsError) { console.error(`Lỗi: ${e.message}`); process.exitCode = 1; return; }
    throw e;
  }
}

const EXPORT_STRING_OPTS = ['template', 'duration', 'by', 'release-orphan', 'link-job', 'job', 'reason'];
// Giá trị của cờ chuỗi có thể bắt đầu bằng "-" (vd. --reason "- đã kiểm tra"): ghép thành --opt=value để parseArgs không coi là cờ.
function joinDashValues(args, known) {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    const nxt = args[i + 1];
    if (a.startsWith('--') && !a.includes('=') && EXPORT_STRING_OPTS.includes(a.slice(2)) && nxt !== undefined && nxt.startsWith('-') && !known.has(nxt)) { out.push(`${a}=${nxt}`); i++; } else out.push(a);
  }
  return out;
}
const printPosting = (r) => {
  console.log('\n===== Dùng khi đăng thủ công — KHÔNG tự đăng =====');
  console.log(`Caption: ${r.caption}\nHashtag: ${r.hashtags.join(' ')}\nCTA: ${r.cta}`);
  for (const [p, v] of Object.entries(r.platformVariants)) console.log(`[${p}] ${typeof v === 'string' ? v : v?.caption ?? ''}`);
  console.log('==================================================');
};

async function exportCmd(rawArgs) {
  const usage = 'Dùng: export <scriptId> --template <id> --duration <30|45|60> --by <tên người xuất> [--allow-demo]\n  hoặc: export --release-orphan <scriptId> --by <tên> --reason <lý do> [--force]\n  hoặc: export --link-job <scriptId> --job <jobId> --by <tên> [--force --reason <lý do>]';
  const known = new Set(['--template', '--duration', '--by', '--allow-demo', '--release-orphan', '--link-job', '--job', '--reason', '--force']);
  let parsed;
  try {
    parsed = parseArgs({ args: joinDashValues(rawArgs, known), allowPositionals: true, options: { template: { type: 'string' }, duration: { type: 'string' }, by: { type: 'string' }, 'allow-demo': { type: 'boolean' }, 'release-orphan': { type: 'string' }, 'link-job': { type: 'string' }, job: { type: 'string' }, reason: { type: 'string' }, force: { type: 'boolean' } } });
  } catch (e) { throw new Error(`Tham số không hợp lệ (${e.message.split('\n')[0]}).\n${usage}`); }
  const { values, positionals } = parsed;
  if (values['release-orphan'] && values['link-job']) throw new Error(`--release-orphan và --link-job không dùng cùng nhau (chỉ một trong hai).\n${usage}`);
  if (values['release-orphan'] && (!values.by || !values.reason)) throw new Error(usage);
  if (values['link-job'] && (!values.by || !values.job)) throw new Error(usage);
  if (!values['release-orphan'] && !values['link-job'] && (!positionals[0] || !values.template || !values.duration || !values.by)) throw new Error(usage);
  const actor = { type: 'human', name: values.by };
  const { config, repos } = await openRepos();
  const lumreels = await loadLumreels();
  try {
    if (values['release-orphan']) {
      console.log('Lưu ý: kiểm tra thư mục jobs của LumReels xem có job nào tạo gần thời điểm reservation trước khi nhả.');
      const r = await releaseExportReservation(values['release-orphan'], { repos, actor, reason: values.reason, jobsDir: lumreels.jobsDir, force: values.force === true });
      console.log(`Đã nhả reservation ${r.reservationId}${r.forced ? ' (FORCE)' : ''}; có thể export lại.`);
      return;
    }
    if (values['link-job']) {
      const r = await linkExportedJob(values['link-job'], { repos, actor, jobId: values.job, readJob: lumreels.readJob, reason: values.reason, force: values.force === true, bannedWords: config.bannedWords });
      console.log(`Đã liên kết script ${values['link-job']} với job ${r.jobId} và chuyển sang exported. Thư mục job: ${path.join(lumreels.jobsDir, r.jobId)}`);
      printPosting(manualPostingInfo(repos.scripts.get(values['link-job']), r.jobId, lumreels));
      return;
    }
    const r = await exportToLumreels(positionals[0], {
      repos, lumreels, templateId: values.template, durationS: /^\d+$/.test(values.duration) ? Number(values.duration) : NaN,
      actor, allowDemo: values['allow-demo'] === true, bannedWords: config.bannedWords,
    });
    console.log(`Đã tạo job LumReels ${r.jobId} (chế độ manual: chờ agent nộp cảnh, CHƯA render, CHƯA đăng).`);
    console.log(`Thư mục job: ${r.jobDir}`);
    printPosting(r);
  } catch (e) {
    if (!(e instanceof ExportError)) throw e;
    console.error(`Lỗi (${e.code}): ${e.message}`);
    for (const i of e.issues ?? []) console.error(`  ${i.severity === 'error' ? 'LỖI' : 'cảnh báo'} ${i.code} (${i.field}): ${i.message}`);
    if (e.reservation) console.error(`  reservation: ${JSON.stringify(e.reservation)}`);
    process.exitCode = 1;
  }
}

async function source(args) {
  const [sub, ...rest] = args;
  if (sub === 'list') {
    const { repos } = await openRepos();
    for (const s of repos.sources.list()) {
      console.log(`${s.id.padEnd(30)} ${s.type.padEnd(11)} tier ${s.tier} tin cậy ${String(reliabilityScore(s, repos.runs.list(`collect:${s.id}`))).padStart(3)} ${s.verified ? 'verified' : 'unverified'} ${s.enabled ? 'enabled' : 'disabled'} fail ${s.failCount ?? 0}  ${s.name}`);
    }
  } else if (sub === 'sync') {
    const { repos, sync } = await openRepos();
    console.log(`Catalog: +${sync.added} mới, ${sync.updated} cập nhật, tổng ${repos.sources.list().length} nguồn`);
  } else if (sub === 'add') {
    const { values, positionals } = parseArgs({ args: rest, options: { name: { type: 'string' }, tier: { type: 'string' }, type: { type: 'string' } }, allowPositionals: true });
    const url = positionals[0];
    if (!url) throw new Error('Dùng: source add <url> --name <tên> --tier <1-3> --type <rss|atom|api|manual>');
    const { repos } = await openRepos();
    const rec = await addSource(repos, { url, name: values.name ?? (() => { try { return new URL(url).hostname; } catch { return url; } })(), tier: Number(values.tier ?? 3), type: values.type ?? 'rss' });
    console.log(`Đã thêm nguồn ${rec.id} (chưa xác minh, đang tắt). Chạy: node trendmind/cli.mjs source verify ${rec.id}`);
  } else if (sub === 'verify') {
    if (!rest[0]) throw new Error('Dùng: source verify <id>');
    const { config, repos } = await openRepos();
    const r = await verifySource(repos, createHttp(), rest[0], config);
    console.log(r.ok ? `OK: parse được ${r.itemCount} item, đã đánh dấu verified (nguồn vẫn tắt cho tới khi bật).` : `THẤT BẠI: ${r.error}`);
    if (!r.ok) process.exitCode = 1;
  } else {
    throw new Error('Dùng: source <list|add|verify|sync>');
  }
}

async function topicCmd(args) {
  const [sub, ...rest] = args;
  if (sub === 'list') {
    const { repos } = await openRepos();
    for (const t of repos.topics.list()) console.log(`${t.id.padEnd(28)} ${t.status.padEnd(9)} ${t.category.padEnd(14)} ${t.title}${t.demo ? ' [DEMO]' : ''}${t.sample ? ' [SAMPLE]' : ''}${t.approvedBy ? `  (duyệt: ${t.approvedBy})` : ''}`);
    return;
  }
  if (sub === 'approve') {
    let parsed;
    try { parsed = parseArgs({ args: rest, allowPositionals: true, options: { by: { type: 'string' } } }); } catch (e) { throw new Error(`Tham số không hợp lệ (${e.message.split('\n')[0]}). Dùng: topic approve <topicId> --by <tên>`); }
    const [topicId] = parsed.positionals;
    if (!topicId || !parsed.values.by) throw new Error('Dùng: topic approve <topicId> --by <tên người duyệt>');
    const { repos } = await openRepos();
    try {
      const t = await approveTopic(repos, topicId, { type: 'human', name: parsed.values.by });
      console.log(`Đã duyệt chủ đề ${t.id} (${t.title}) bởi ${t.approvedBy}. Tên người duyệt do bạn tự khai (tool cục bộ, không xác thực).`);
    } catch (e) { if (e instanceof TransitionError) { console.error(`Lỗi (${e.code}): ${e.message}`); process.exitCode = 1; return; } throw e; }
    return;
  }
  throw new Error('Dùng: topic <list|approve>');
}

async function metricsCmd(args) {
  const [sub, file] = args;
  if (sub !== 'import' || !file || args.length > 2) throw new Error('Dùng: metrics import <file.csv>');
  let st;
  try { st = fs.statSync(file); } catch (e) { throw new Error(`Không đọc được file: ${e.code ?? e.message}`); }
  if (!st.isFile()) throw new Error('Đường dẫn không phải file');
  if (st.size > MAX_CSV_BYTES) throw new Error(`File quá lớn (tối đa ${MAX_CSV_BYTES / 1024 / 1024} MB)`);
  const { repos } = await openRepos();
  try {
    const r = await importMetricsCsv(repos, fs.readFileSync(file, 'utf8'));
    console.log(`Nhập ${r.imported} dòng, bỏ qua ${r.skipped} dòng trùng, ${r.errors.length} lỗi.`);
    for (const w of r.warnings) console.log(`  cảnh báo (dòng ${w.line}): ${w.message}`);
    for (const e of r.errors) console.error(`  LỖI dòng ${e.line} [${e.code}]: ${e.message}`);
    if (r.errors.length) process.exitCode = 1;
  } catch (e) {
    if (e instanceof CsvLimitError) { console.error(`Lỗi (${e.code}): ${e.message}`); process.exitCode = 1; return; }
    throw e;
  }
}

async function publicationsCmd() {
  const { repos } = await openRepos();
  const ps = repos.publications.list();
  if (!ps.length) { console.log('Chưa có bài đăng nào được ghi nhận (ghi nhận trong giao diện, mục Published Content).'); return; }
  for (const p of ps) console.log(`${p.id}  ${p.platform.padEnd(16)} ${String(p.publishedAt ?? '—').slice(0, 10)}  ${p.durationS ?? '?'}s  script ${p.scriptId}  số dòng chỉ số ${repos.metrics.list({ publicationId: p.id }).length}${p.demo ? ' [DEMO]' : ''}${p.url ? `  ${p.url}` : ''}`);
}

const jobLine = (r) => `${r.job}: ${r.status} (${r.startedAt})${Object.keys(r.stats ?? {}).length ? ` ${JSON.stringify(Object.fromEntries(Object.entries(r.stats).filter(([k]) => k !== 'perSource')))}` : ''}${r.errors?.length ? `\n  lỗi: ${r.errors.join('; ')}` : ''}`;

async function runCmd(args) {
  const [name, ...rest] = args;
  if (!name || rest.length) throw new Error(`Dùng: run <${JOBS.join('|')}>`);
  if (!JOBS.includes(name)) throw new UnknownJobError(name);
  const { config, repos } = await openRepos();
  const { provider, warnings } = await createProvider(config);
  for (const w of warnings) console.warn(`Cảnh báo LLM: ${w}`);
  const run = await runJob(name, { repos, config, http: createHttp(), llm: provider, now: new Date(), knowledgeDir: config.knowledgeDir });
  console.log(jobLine(run));
  if (run.status === 'partial') console.warn(`CẢNH BÁO: ${name} chỉ chạy một phần (partial); xem dòng lỗi ở trên.`);
  if (run.status === 'error') process.exitCode = 1; // partial giữ mã 0
}

async function runDueCmd(args) {
  if (args.length) throw new Error('Dùng: run-due (không có tham số)');
  const { config, repos } = await openRepos();
  const { provider, warnings } = await createProvider(config);
  for (const w of warnings) console.warn(`Cảnh báo LLM: ${w}`);
  const r = await runDue({ repos, config, http: createHttp(), llm: provider, now: new Date(), knowledgeDir: config.knowledgeDir, onJob: (run) => { console.log(jobLine(run)); if (run.status === 'partial') console.warn(`CẢNH BÁO: ${run.job} chỉ chạy một phần (partial)`); if (run.status === 'error') process.exitCode = 1; } });
  for (const x of r.skipped.filter((k) => k.reason !== 'disabled' && k.reason !== 'not_due')) {
    console.log(`${x.job}: bỏ qua (${x.reason === 'running' ? 'đang chạy ở nơi khác' : x.reason})`);
    if (x.reason === 'retry_exhausted') { console.error(`LỖI: ${x.job} đã hết lượt thử lại, cần kiểm tay`); process.exitCode = 1; }
  }
  if (r.locked) console.log('Đang có run-due khác chạy (khoá run-due.lock): bỏ qua lần này.');
  else if (!r.ran.length) console.log('Không có job nào đến hạn.');
}

async function scheduleCmd(args) {
  if (args[0] !== 'list' || args.length > 1) throw new Error('Dùng: schedule list');
  const { config, repos } = await openRepos();
  const now = new Date();
  for (const j of JOBS) {
    const s = config.schedules[j];
    const next = nextFire(s.cron, now, config.timezoneOffsetMinutes);
    console.log(`${j.padEnd(20)} ${s.cron.padEnd(14)} ${s.enabled ? 'bật' : 'tắt'}  lần chạy gần nhất: ${lastRunAt(repos, j) ?? '—'}  kế tiếp: ${next ? next.toISOString() : '—'}${s.enabled ? '' : ' (đang tắt)'}`);
  }
  console.log('Lịch tính theo UTC cộng timezoneOffsetMinutes. Hệ thống không tự chạy nền: dùng cron/launchd gọi `npm run tm -- run-due`.');
}

const cmd = process.argv[2];
if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') {
  help();
} else if (cmd === 'seed' || cmd === 'serve' || cmd === 'collect' || cmd === 'source' || cmd === 'topic' || cmd === 'research' || cmd === 'score' || cmd === 'content' || cmd === 'export' || cmd === 'metrics' || cmd === 'publications' || cmd === 'run' || cmd === 'run-due' || cmd === 'schedule') {
  try { await ({ seed: () => seed(process.argv.slice(3)), serve, collect: () => collect(process.argv.slice(3)), source: () => source(process.argv.slice(3)), topic: () => topicCmd(process.argv.slice(3)), research: () => research(process.argv.slice(3)), score: () => score(process.argv.slice(3)), content: () => content(process.argv.slice(3)), export: () => exportCmd(process.argv.slice(3)), metrics: () => metricsCmd(process.argv.slice(3)), publications: publicationsCmd, run: () => runCmd(process.argv.slice(3)), 'run-due': () => runDueCmd(process.argv.slice(3)), schedule: () => scheduleCmd(process.argv.slice(3)) })[cmd](); } catch (e) { console.error(`Lỗi: ${e.message}`); process.exit(1); }
} else if (COMMANDS.some(([c]) => c === cmd)) {
  console.error(`Lệnh "${cmd}" chưa được triển khai.`);
  process.exit(1);
} else {
  console.error(`Lệnh không hợp lệ: "${cmd}". Chạy "node trendmind/cli.mjs help" để xem danh sách.`);
  process.exit(1);
}
