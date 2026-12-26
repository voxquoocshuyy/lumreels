import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { loadConfig, getSecrets, resolveConfigPath, DEFAULT_CONFIG_PATH } from '../src/config/index.mjs';

function tmpFile(obj) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'tm-cfg-'));
  const f = path.join(d, 'trendmind.config.json');
  fs.writeFileSync(f, typeof obj === 'string' ? obj : JSON.stringify(obj));
  return f;
}

test('mặc định', () => {
  const c = loadConfig({});
  assert.equal(c.llm.provider, 'claude-cli');
  assert.equal(c.port, 4500);
  assert.equal(c.scoring.version, '1');
  assert.deepEqual(c.scoring.weights, { momentum: 0.25, growth: 0.2, business: 0.2, viral: 0.15, differentiation: 0.1, credibility: 0.1 });
  assert.deepEqual(c.scoring.buckets, {
    trendingNow: { momentumMin: 70 },
    emerging: { momentumMin: 40, growthMin: 65 },
    longTerm: { growthMin: 65, businessMin: 65, momentumMax: 50 },
  });
  assert.equal(c.minSample, 5);
  assert.ok(c.bannedWords.includes('sốc') && c.bannedWords.includes('guaranteed'));
  assert.deepEqual(c.schedules, {
    'collect-daily': { cron: '0 6 * * *', enabled: false, maxRetries: 3 }, 'report-daily': { cron: '30 6 * * *', enabled: false, maxRetries: 3 },
    'research-weekly': { cron: '0 7 * * 1', enabled: false, maxRetries: 3 }, ideas: { cron: '0 8 * * 1', enabled: false, maxRetries: 3 },
    refresh: { cron: '0 5 * * *', enabled: false, maxRetries: 3 }, 'performance-report': { cron: '0 9 * * 1', enabled: false, maxRetries: 3 },
  });
  assert.ok(path.isAbsolute(c.dataDir) && path.isAbsolute(c.knowledgeDir));
});

test('trọng số tổng ≠ 1 → lỗi nêu tên khoá', () => {
  const f = tmpFile({ scoring: { weights: { momentum: 0.5, growth: 0.2, business: 0.2, viral: 0.15, differentiation: 0.1, credibility: 0.1 } } });
  assert.throws(() => loadConfig({}, f), /scoring\.weights/);
});

test('khoá sai kiểu → lỗi nêu tên khoá', () => {
  const f = tmpFile({ port: 'abc' });
  assert.throws(() => loadConfig({}, f), /port/);
  const g = tmpFile({ llm: { provider: 'gpt' } });
  assert.throws(() => loadConfig({}, g), /llm\.provider/);
});

test('JSON hỏng → lỗi rõ ràng', () => {
  assert.throws(() => loadConfig({}, tmpFile('{oops')), /trendmind\.config\.json/);
});

test('file không tồn tại → dùng mặc định', () => {
  assert.equal(loadConfig({}, '/nonexistent/x.json').port, 4500);
});

test('file gộp đè mặc định (merge sâu)', () => {
  const f = tmpFile({ port: 5000, minSample: 8, scoring: { buckets: { trendingNow: { momentumMin: 80 } } } });
  const c = loadConfig({}, f);
  assert.equal(c.port, 5000);
  assert.equal(c.minSample, 8);
  assert.equal(c.scoring.buckets.trendingNow.momentumMin, 80);
  assert.equal(c.scoring.buckets.emerging.growthMin, 65);
});

test('env ghi đè file', () => {
  const f = tmpFile({ port: 5000, llm: { provider: 'offline' } });
  const c = loadConfig({ TRENDMIND_PORT: '4600', TRENDMIND_LLM_PROVIDER: 'anthropic' }, f);
  assert.equal(c.port, 4600);
  assert.equal(c.llm.provider, 'anthropic');
  assert.throws(() => loadConfig({ TRENDMIND_PORT: '99999' }), /TRENDMIND_PORT/);
  assert.throws(() => loadConfig({ TRENDMIND_LLM_PROVIDER: 'x' }), /TRENDMIND_LLM_PROVIDER/);
});

test('khoá bí mật không lọt vào Config/JSON', () => {
  const key = 'sk-ant-VERYSECRET-123';
  const tok = 'ghp_TOKENSECRET456';
  const c = loadConfig({ ANTHROPIC_API_KEY: key, GITHUB_TOKEN: tok });
  const s = JSON.stringify(c);
  assert.ok(!s.includes(key) && !s.includes(tok));
  assert.equal(c.hasAnthropicKey, true);
  assert.equal(c.github.hasToken, true);
  assert.equal(loadConfig({}).hasAnthropicKey, false);
  assert.deepEqual(getSecrets({ ANTHROPIC_API_KEY: key, GITHUB_TOKEN: tok }), { anthropicApiKey: key, githubToken: tok });
});

test('khoá không rò qua lỗi validate', () => {
  const f = tmpFile({ port: 'abc' });
  try { loadConfig({ ANTHROPIC_API_KEY: 'sk-ant-LEAK' }, f); assert.fail('phải ném'); }
  catch (e) { assert.ok(!String(e.message).includes('sk-ant-LEAK')); }
});

test('B2: TRENDMIND_CONFIG_PATH đặt mà file thiếu -> lỗi tường minh; đường dẫn mặc định được phép vắng', () => {
  assert.throws(() => loadConfig({ TRENDMIND_CONFIG_PATH: '/nonexistent/dir/cfg.json' }), /TRENDMIND_CONFIG_PATH.*không đọc được/);
  assert.doesNotThrow(() => loadConfig({}, '/nonexistent/x.json')); // đường dẫn truyền tường minh trong test: không đổi hành vi cũ
  assert.equal(resolveConfigPath({}), DEFAULT_CONFIG_PATH);
  assert.equal(resolveConfigPath({ TRENDMIND_CONFIG_PATH: '/x/y.json' }), '/x/y.json');
  const f = tmpFile({ port: 4601 });
  assert.equal(loadConfig({ TRENDMIND_CONFIG_PATH: f }).port, 4601);
});

test('B2: serve ghi cài đặt lịch vào file TRENDMIND_CONFIG_PATH (không phải file mặc định của repo)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tm-serve-'));
  const cfg = path.join(dir, 'my.json'); fs.writeFileSync(cfg, '{}');
  const port = await new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
  const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'cli.mjs');
  const child = spawn(process.execPath, [cli, 'serve'], { env: { ...process.env, TRENDMIND_PORT: String(port), TRENDMIND_DATA_DIR: path.join(dir, 'd'), TRENDMIND_KNOWLEDGE_DIR: path.join(dir, 'k'), TRENDMIND_CONFIG_PATH: cfg, TRENDMIND_LLM_PROVIDER: 'offline' }, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    await new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('serve không khởi động')), 15000); child.stdout.on('data', (d) => { if (String(d).includes('chạy tại')) { clearTimeout(t); res(); } }); child.on('exit', () => rej(new Error('serve thoát sớm'))); });
    const r = await fetch(`http://127.0.0.1:${port}/api/settings/schedules`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ schedules: { refresh: { cron: '0 4 * * *', enabled: true } } }) });
    assert.equal(r.status, 200);
    assert.equal(JSON.parse(fs.readFileSync(cfg, 'utf8')).schedules.refresh.cron, '0 4 * * *');
  } finally { child.removeAllListeners('exit'); child.kill('SIGKILL'); }
});
