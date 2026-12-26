// Ranh giới LumReels: chỉ những file này được import generator/ (code của LumReels).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.mjs') ? [path.join(d, e.name)] : []));

test('chỉ export-lumreels.mjs và 4 file llm/ import generator/', () => {
  const re = /(?:from\s+|import\s*\(\s*)['"][^'"]*generator\/[^'"]*['"]/;
  const found = walk(SRC).filter((f) => re.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(SRC, f).split(path.sep).join('/')).sort();
  assert.deepEqual(found, ['content/export-lumreels.mjs', 'llm/anthropic.mjs', 'llm/claude-cli.mjs', 'llm/index.mjs', 'llm/provider.mjs']);
});

test('SDK @anthropic-ai/sdk chỉ được import động trong llm/anthropic.mjs và llm/index.mjs', () => {
  const found = walk(SRC).filter((f) => /@anthropic-ai\/sdk['"]/.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(SRC, f).split(path.sep).join('/')).sort();
  assert.deepEqual(found, ['llm/anthropic.mjs', 'llm/index.mjs']);
  for (const f of found) assert.ok(!/^\s*import\s[^;]*@anthropic-ai\/sdk/m.test(fs.readFileSync(path.join(SRC, f), 'utf8')), `${f}: không import tĩnh SDK`);
});
