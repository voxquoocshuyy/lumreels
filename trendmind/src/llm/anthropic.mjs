// Provider anthropic: SDK @anthropic-ai/sdk (chỉ import ở đây, nạp lười). Khoá chỉ nằm trong closure, không vào lỗi/log/JSON.
import { MODEL_IDS, costOf } from '../../../generator/config.mjs';
import { makeProvider, redact, validateModel, resolveModelId, DEFAULT_MAX_TOKENS } from './provider.mjs';

export const DEFAULT_MODEL = MODEL_IDS.sonnet;
const TIMEOUT_MS = 120_000;

async function defaultSdk(opts) {
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  return new Anthropic(opts);
}

export function createAnthropicProvider({ apiKey, model, sdkImpl = defaultSdk } = {}) {
  const useModel = resolveModelId(validateModel(model)) || DEFAULT_MODEL;
  let client;
  const call = async ({ system, prompt, maxTokens }) => {
    try {
      client ??= await sdkImpl({ apiKey, maxRetries: 2, timeout: TIMEOUT_MS });
      const msg = await client.messages.create({
        model: useModel, max_tokens: maxTokens || DEFAULT_MAX_TOKENS, system,
        messages: [{ role: 'user', content: prompt }],
      });
      if (msg.stop_reason === 'refusal') throw new Error(`${useModel} từ chối trả lời`);
      const text = (msg.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n');
      const u = msg.usage || {};
      const inTokens = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
      return { text, truncated: msg.stop_reason === 'max_tokens', usage: { inTokens, outTokens: u.output_tokens || 0, costUsd: +costOf(useModel, u).toFixed(6) } };
    } catch (e) {
      // che khoá, giữ status nếu có; không ném lại object lỗi gốc (có thể chứa header)
      const status = e?.status ? ` ${e.status}` : '';
      let m = redact(e?.message);
      if (apiKey) m = m.split(apiKey).join('[REDACTED]');
      throw new Error(`Anthropic API${status}: ${m.slice(0, 300)}`);
    }
  };
  return makeProvider('anthropic', call, { model: useModel });
}
