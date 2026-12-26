// Chọn provider theo config.llm.provider; thiếu điều kiện -> lùi về offline kèm warning (không throw).
import { validateModel } from './provider.mjs';
import { getSecrets } from '../config/index.mjs';
import { findClaude } from '../../../generator/claude.mjs';
import { createOfflineProvider } from './offline.mjs';
import { createClaudeCliProvider } from './claude-cli.mjs';
import { createAnthropicProvider } from './anthropic.mjs';

export { LlmOutputError, NotSupportedOffline, RULES_BLOCK, withRules, wrapUntrusted, extractJson } from './provider.mjs';
export { registerOffline, createOfflineProvider, resetOfflineRegistry } from './offline.mjs';

export async function createProvider(config, { spawnImpl, sdkImpl, env = process.env, findClaudeImpl = findClaude, importSdk = () => import('@anthropic-ai/sdk') } = {}) {
  const warnings = [];
  const want = config?.llm?.provider || 'offline';
  let model = config?.llm?.model;
  try { validateModel(model); } catch (e) { warnings.push(`${e.message}: bỏ qua, dùng model mặc định.`); model = undefined; }
  if (want === 'claude-cli') {
    let bin = null;
    let findErr = '';
    try { bin = findClaudeImpl(); } catch (e) { bin = null; findErr = ` (${String(e?.message ?? e).slice(0, 160)})`; }
    if (bin) return { provider: createClaudeCliProvider({ spawnImpl, model }), warnings };
    warnings.push('Không tìm thấy lệnh claude (cài Claude Code hoặc đặt CLAUDE_BIN): dùng chế độ offline (phân loại theo từ khoá).' + findErr);
  } else if (want === 'anthropic') {
    const { anthropicApiKey } = getSecrets(env);
    if (!anthropicApiKey) warnings.push('Thiếu ANTHROPIC_API_KEY: dùng chế độ offline (phân loại theo từ khoá).');
    else {
      let impl = sdkImpl;
      if (!impl) {
        try { const mod = await importSdk(); const Sdk = mod.default ?? mod; impl = (o) => new Sdk(o); }
        catch { warnings.push('Không nạp được @anthropic-ai/sdk: dùng chế độ offline.'); }
      }
      if (impl) return { provider: createAnthropicProvider({ apiKey: anthropicApiKey, model, sdkImpl: impl }), warnings };
    }
  } else if (want !== 'offline') {
    warnings.push(`llm.provider không hợp lệ: ${String(want).slice(0, 40)}; dùng chế độ offline.`);
  }
  return { provider: createOfflineProvider(), warnings };
}
