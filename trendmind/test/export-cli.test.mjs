// Test CLI export (spawn): chỉ các đường LỖI/usage, thư mục dữ liệu tạm; không bao giờ tạo job LumReels.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CLI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'cli.mjs');
const dirs = [];
const cli = (...args) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trendmind-cli-')); dirs.push(dir);
  return spawnSync(process.execPath, [CLI, 'export', ...args], { env: { ...process.env, TRENDMIND_DATA_DIR: dir }, encoding: 'utf8', timeout: 30000 });
};
after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

test('export không đủ tham số -> exit != 0 và in usage', () => {
  const r = cli('x');
  assert.notEqual(r.status, 0); assert.match(r.stderr, /Dùng: export/);
});
test('--release-orphan thiếu --reason -> exit != 0 + usage', () => {
  const r = cli('--release-orphan', 'x', '--by', 'Lan');
  assert.notEqual(r.status, 0); assert.match(r.stderr, /Dùng: export/);
});
test('--link-job thiếu --job -> exit != 0 + usage', () => {
  const r = cli('--link-job', 'x', '--by', 'Lan');
  assert.notEqual(r.status, 0); assert.match(r.stderr, /Dùng: export/);
});
test('script không tồn tại -> exit != 0 và ScriptNotFound', () => {
  const r = cli('--release-orphan', 'khong-co', '--by', 'Lan', '--reason', 'x');
  assert.notEqual(r.status, 0); assert.match(r.stderr, /ScriptNotFound/);
  const e = cli('khong-co', '--template', '001', '--duration', '30', '--by', 'Lan');
  assert.notEqual(e.status, 0); assert.match(e.stderr, /ScriptNotFound/);
});
test('--release-orphan cùng --link-job -> exit != 0', () => {
  const r = cli('--release-orphan', 'x', '--link-job', 'x', '--job', 'j', '--by', 'Lan', '--reason', 'r');
  assert.notEqual(r.status, 0); assert.match(r.stderr, /không dùng cùng|một trong/);
});
test('--reason có thể bắt đầu bằng dấu "-" (không bị coi là cờ)', () => {
  const r = cli('--release-orphan', 'khong-co', '--by', 'Lan', '--reason', '- đã kiểm tra jobs/');
  assert.match(r.stderr, /ScriptNotFound/); assert.doesNotMatch(r.stderr, /argument|Unknown option/i);
});
test('--reason --force (thiếu giá trị) -> exit != 0, thông báo usage thân thiện, không lộ TypeError', () => {
  const r = cli('--release-orphan', 'x', '--by', 'Lan', '--reason', '--force');
  assert.notEqual(r.status, 0); assert.match(r.stderr, /Dùng: export/); assert.doesNotMatch(r.stderr, /TypeError|ERR_PARSE_ARGS|at .*\.mjs/);
});
