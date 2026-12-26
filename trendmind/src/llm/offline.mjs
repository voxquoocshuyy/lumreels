// Provider offline: không mạng, không process. Trả lời theo luật cho các `task` đã đăng ký.
import { LlmOutputError, NotSupportedOffline } from './provider.mjs';

const registry = new Map();
/** Đăng ký handler offline: fn({system, prompt, schema}) -> data (đồng bộ hoặc Promise). */
export function registerOffline(task, fn) { registry.set(task, fn); }

// Từ khoá cho 6 mảng (chữ thường, khớp chuỗi con). Đếm số từ khoá trúng; hoà -> thứ tự khai báo.
const KEYWORDS = {
  'ai-agents': ['agent', 'mcp', 'tool calling', 'tool use', 'autonomous', 'langgraph', 'crewai', 'autogen', 'tác tử'],
  'ai-seo-geo': ['seo', 'geo', 'aeo', 'search engine', 'serp', 'ai overview', 'generative engine', 'citation', 'tìm kiếm'],
  'ai-wallet': ['wallet', 'ví', 'stablecoin', 'usdc', 'payment', 'thanh toán', 'x402', 'custody'],
  'agent-economy': ['agent economy', 'marketplace', 'agent-to-agent', 'a2a', 'machine-to-machine', 'kinh tế agent', 'monetization'],
  'ai-business': ['business', 'enterprise', 'roi', 'revenue', 'doanh nghiệp', 'kinh doanh', 'startup', 'saas', 'adoption'],
  'ai-ecosystem': ['llm', 'model', 'foundation', 'openai', 'anthropic', 'gemini', 'llama', 'open-source', 'gpu', 'inference', 'hugging face'],
};

// Khớp theo ranh giới từ, nhận biết Unicode: 'geo' không khớp trong 'geometry'.
const esc = (k) => k.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const KEYWORD_RES = Object.fromEntries(Object.entries(KEYWORDS).map(([c, kws]) => [c, kws.map((k) => new RegExp(`(?<![\\p{L}\\p{N}])${esc(k)}(?![\\p{L}\\p{N}])`, 'u'))]));

export function classifyByKeywords(text) {
  const t = String(text ?? '').toLowerCase();
  let best = null; let bestN = 0;
  for (const [cat, res] of Object.entries(KEYWORD_RES)) {
    const n = res.reduce((a, re) => a + (re.test(t) ? 1 : 0), 0);
    if (n > bestN) { best = cat; bestN = n; }
  }
  return { category: best, confidence: 'low' };
}

registerOffline('classify', ({ prompt }) => classifyByKeywords(prompt));

/** Chỉ cho test: xoá handler tự đăng ký, khôi phục các handler dựng sẵn. */
export function resetOfflineRegistry() {
  registry.clear();
  registerOffline('classify', ({ prompt }) => classifyByKeywords(prompt));
}

export function createOfflineProvider() {
  return {
    name: 'offline',
    async complete({ system, prompt, schema, task }) {
      const fn = task ? registry.get(task) : undefined;
      if (!fn) throw new NotSupportedOffline(task);
      const data = await fn({ system, prompt, schema });
      const r = schema.safeParse(data);
      if (!r.success) throw new LlmOutputError('offline', r.error.issues.slice(0, 3).map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; '));
      return { data: r.data, usage: { inTokens: 0, outTokens: 0, costUsd: 0 } };
    },
  };
}
