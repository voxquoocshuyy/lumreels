// Provider claude-cli: `claude -p` headless, KHÔNG tool, KHÔNG MCP, không lưu phiên, trong thư mục tạm trống.
// Prompt qua stdin, system qua --system-prompt (cờ có thật, xác minh bằng `claude -p --help`).
// Cách ly: KHÔNG dùng --bare (bare chỉ nhận ANTHROPIC_API_KEY, không đọc đăng nhập OAuth/keychain của Claude Code, mà provider
// này cố ý dùng đăng nhập đó). Thay vào đó: --setting-sources project (bỏ settings/hook/plugin cấp user, thư mục tạm trống nên
// project không có gì), --disable-slash-commands (tắt skills), --strict-mcp-config (không MCP), --tools "".
// Rủi ro còn lại: CLAUDE.md cấp user (~/.claude/CLAUDE.md) có thể vẫn được nạp; bị khống chế bởi --system-prompt + RULES_BLOCK và không có tool.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnClaude } from '../../../generator/claude.mjs';
import { makeProvider, redact, validateModel } from './provider.mjs';
import { log } from '../util/log.mjs';

export const DEFAULT_TIMEOUT_MS = 120_000;
export const MAX_STDOUT_BYTES = 4_000_000;
const MAX_STDERR_BYTES = 4000;

export function claudeArgs({ system, model }) {
  return [
    '-p', '--output-format', 'json',
    '--tools', '',
    '--strict-mcp-config',
    '--setting-sources', 'project',
    '--disable-slash-commands',
    '--no-session-persistence',
    '--system-prompt', system,
    ...(model ? ['--model', model] : []),
  ];
}

// Env cho tiến trình con: allow-list (không chuyển GITHUB_TOKEN, ANTHROPIC_API_KEY hay bí mật khác). CLAUDE_*/XDG_*/LC_* giữ lại để CLI tìm đăng nhập/cấu hình của nó.
const ENV_ALLOW = /^(PATH|HOME|USER|LOGNAME|LANG|LANGUAGE|TERM|TMPDIR|TMP|TEMP|SHELL|SystemRoot|USERPROFILE|APPDATA|LOCALAPPDATA|LC_[A-Z_]+|CLAUDE_[A-Z0-9_]+|XDG_[A-Z_]+)$/;
export function buildChildEnv(env = process.env) {
  const out = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined && ENV_ALLOW.test(k) && !/(KEY|TOKEN|SECRET|PASSWORD)/i.test(k.replace(/^CLAUDE_CODE_OAUTH_TOKEN$/, ''))) out[k] = v;
  return out;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function createClaudeCliProvider({
  spawnImpl = spawnClaude, model, timeoutMs = DEFAULT_TIMEOUT_MS, maxStdoutBytes = MAX_STDOUT_BYTES,
  killGraceMs = 2000, closeWaitMs = 3000,
} = {}) {
  validateModel(model);
  const call = async ({ system, prompt }) => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'trendmind-llm-'));
    try {
      const env = buildChildEnv(); // allow-list; dùng đăng nhập Claude Code, không dùng khoá API
      let p;
      try { p = spawnImpl(claudeArgs({ system, model }), { cwd, windowsHide: true, env }); } catch (e) { throw new Error(`spawn claude lỗi: ${redact(e.message)}`); }
      let buf = ''; let bytes = 0; let err = '';
      let onFail; const failed = new Promise((r) => { onFail = r; });
      const closed = new Promise((r) => { p.on('close', (code) => r({ code })); p.on('error', (e) => r({ error: e })); });
      p.stdout.setEncoding?.('utf8'); p.stderr.setEncoding?.('utf8');
      p.stdout.on('data', (d) => {
        bytes += Buffer.byteLength(d);
        if (bytes > maxStdoutBytes) return onFail(new Error('đầu ra claude vượt giới hạn kích thước'));
        buf += d;
      });
      p.stderr.on('data', (d) => { if (err.length < MAX_STDERR_BYTES) err += String(d).slice(0, MAX_STDERR_BYTES - err.length); });
      p.stdin.on('error', () => { /* tiến trình chết sớm */ });
      const timer = setTimeout(() => onFail(new Error(`claude quá ${Math.round(timeoutMs / 1000)}s, đã dừng`)), timeoutMs);
      p.stdin.end(prompt);
      const first = await Promise.race([closed, failed]);
      clearTimeout(timer);
      if (first instanceof Error) {
        // SIGTERM, rồi SIGKILL sau killGraceMs; chờ close (có hạn) trước khi xoá thư mục tạm.
        try { p.kill('SIGTERM'); } catch { /* đã chết */ }
        const k = setTimeout(() => { try { p.kill('SIGKILL'); } catch { /* */ } }, killGraceMs); k.unref?.();
        await Promise.race([closed, sleep(closeWaitMs)]);
        clearTimeout(k);
        try { p.stdout.destroy?.(); p.stderr.destroy?.(); } catch { /* */ }
        throw first;
      }
      if (first.error) throw new Error(`spawn claude lỗi: ${redact(first.error.message)}`);
      let r = null;
      try { r = JSON.parse(buf.trim().split(/\r?\n/).pop()); } catch { /* không phải JSON */ }
      if (first.code !== 0 || (r && r.is_error)) {
        const why = redact((r?.result || err || buf || '').toString().trim().slice(-400));
        throw new Error(`claude thoát mã ${first.code}: ${why || 'không có thông báo'}`);
      }
      const text = r && typeof r.result === 'string' ? r.result : buf;
      // Dấu hiệu cắt cụt/dừng sớm trong envelope: stop_reason max_tokens, subtype error_max_turns/…max…
      const truncated = !!r && (r.stop_reason === 'max_tokens' || /max/i.test(String(r.subtype || '')) && r.subtype !== 'success');
      const u = r?.usage;
      const inTok = u ? (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) : null;
      return { text, truncated, usage: { inTokens: inTok, outTokens: u ? (u.output_tokens || 0) : null, costUsd: Number.isFinite(r?.total_cost_usd) && r.total_cost_usd >= 0 ? r.total_cost_usd : null } };
    } finally {
      try { fs.rmSync(cwd, { recursive: true, force: true }); } catch (e) { log('warn', 'claude-cli: không xoá được thư mục tạm', { reason: e?.code ?? 'rm' }); } // không che lỗi gốc
    }
  };
  return makeProvider('claude-cli', call);
}
