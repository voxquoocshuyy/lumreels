// Cấu hình TRENDMIND: mặc định < trendmind.config.json < biến môi trường. Validate bằng zod.
// Khoá/token KHÔNG nằm trong Config có thể serialize: chỉ có boolean (hasAnthropicKey, github.hasToken),
// còn giá trị lấy qua getSecrets(env).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { JOB_NAMES, parseCron } from '../automation/schedule.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const DEFAULT_CONFIG_PATH = path.join(ROOT, 'trendmind.config.json');

const WEIGHT_KEYS = ['momentum', 'growth', 'business', 'viral', 'differentiation', 'credibility'];
const pct = z.number().min(0).max(100);

const weightsSchema = z.object({
  momentum: z.number().min(0), growth: z.number().min(0), business: z.number().min(0),
  viral: z.number().min(0), differentiation: z.number().min(0), credibility: z.number().min(0),
}).strict().superRefine((w, ctx) => {
  const sum = WEIGHT_KEYS.reduce((a, k) => a + w[k], 0);
  if (Math.abs(sum - 1) > 1e-6) ctx.addIssue({ code: 'custom', message: `tổng trọng số phải bằng 1 (hiện ${sum})` });
});

const scheduleSchema = z.object({
  cron: z.string().min(1).superRefine((c, ctx) => { try { parseCron(c); } catch (e) { ctx.addIssue({ code: 'custom', message: e.message }); } }),
  enabled: z.boolean(),
  maxRetries: z.number().int().min(0).max(10).default(3), // số lần thử lại tối đa sau lỗi cho mỗi lần chạy theo lịch
}).strict();

const schema = z.object({
  dataDir: z.string().min(1),
  knowledgeDir: z.string().min(1),
  port: z.number().int().min(1).max(65535),
  llm: z.object({
    provider: z.enum(['claude-cli', 'anthropic', 'offline']),
    model: z.string().min(1).optional(),
  }).strict(),
  scoring: z.object({
    version: z.string().min(1),
    weights: weightsSchema,
    minSnapshotAgeHours: z.number().min(0), // snapshot chỉ số phải cũ ít nhất chừng này giờ mới làm baseline tăng trưởng
    b2aBusinessCeiling: pct, // trần Business cho chủ đề B2A/agent-economy khi chưa có evidence hợp lệ
    buckets: z.object({
      trendingNow: z.object({ momentumMin: pct }).strict(),
      emerging: z.object({ momentumMin: pct, growthMin: pct }).strict(),
      longTerm: z.object({ growthMin: pct, businessMin: pct, momentumMax: pct }).strict(),
    }).strict(),
  }).strict(),
  // Mỗi job: cron 5 trường (kiểm bằng parseCron lúc nạp) + enabled (mặc định TẮT: người dùng tự bật).
  schedules: z.object(Object.fromEntries(JOB_NAMES.map((j) => [j, scheduleSchema]))).strict(),
  timezoneOffsetMinutes: z.number().int().min(-840).max(840), // lệch so với UTC để tính cron; không xử lý DST
  automation: z.object({
    researchMaxTopicsPerRun: z.number().int().min(1).max(50), // chặn chi phí LLM của research-weekly/ideas
    retryMinutes: z.number().int().min(1).max(1440),
  }).strict(),
  bannedWords: z.array(z.string().min(1)),
  minSample: z.number().int().min(1),
}).strict();

export const DEFAULTS = Object.freeze({
  dataDir: path.join(ROOT, 'trendmind', 'data'),
  knowledgeDir: path.join(ROOT, 'trendmind', 'knowledge'),
  port: 4500,
  llm: { provider: 'claude-cli' },
  scoring: {
    version: '1',
    weights: { momentum: 0.25, growth: 0.2, business: 0.2, viral: 0.15, differentiation: 0.1, credibility: 0.1 },
    minSnapshotAgeHours: 24,
    b2aBusinessCeiling: 60,
    buckets: {
      trendingNow: { momentumMin: 70 },
      emerging: { momentumMin: 40, growthMin: 65 },
      longTerm: { growthMin: 65, businessMin: 65, momentumMax: 50 },
    },
  },
  schedules: {
    'collect-daily': { cron: '0 6 * * *', enabled: false },
    'report-daily': { cron: '30 6 * * *', enabled: false },
    'research-weekly': { cron: '0 7 * * 1', enabled: false },
    ideas: { cron: '0 8 * * 1', enabled: false },
    refresh: { cron: '0 5 * * *', enabled: false },
    'performance-report': { cron: '0 9 * * 1', enabled: false },
  },
  timezoneOffsetMinutes: 0,
  automation: { researchMaxTopicsPerRun: 5, retryMinutes: 15 },
  bannedWords: [
    'sốc', 'chấn động', 'bí mật động trời', 'kinh hoàng', 'không thể tin nổi', '100% chắc chắn', 'chắc chắn thành công',
    'shocking', 'guaranteed', "you won't believe", 'mind-blowing', 'secret they dont want you to know', '100% certain',
  ],
  minSample: 5,
});

// Nạp .env ở gốc repo, không ghi đè biến đã có (cùng cách generator/config.mjs).
let envLoaded = false;
function loadEnvFile() {
  if (envLoaded) return;
  envLoaded = true;
  const f = path.join(ROOT, '.env');
  if (!fs.existsSync(f)) return;
  for (const raw of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf('=');
    if (i < 1) continue;
    const k = line.slice(0, i).trim();
    let v = line.slice(i + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (process.env[k] === undefined) process.env[k] = v;
  }
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
function merge(base, over) {
  if (!isObj(base) || !isObj(over)) return over === undefined ? base : over;
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = k in base ? merge(base[k], v) : v;
  return out;
}

function checkScheduleShapes(parsed) {
  const sch = parsed.schedules;
  if (!isObj(sch)) return;
  for (const [j, v] of Object.entries(sch)) {
    if (!isObj(v)) throw new Error(`Cấu hình không hợp lệ: schedules.${j} phải là {cron, enabled}; xem trendmind.config.example.json (định dạng chuỗi cũ không còn dùng)`);
  }
}

function readFile(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return {};
  let parsed;
  try { parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')); }
  catch (e) { throw new Error(`Cấu hình không hợp lệ: không đọc được ${path.basename(filePath)}: ${e.message}`); }
  if (!isObj(parsed)) throw new Error(`Cấu hình không hợp lệ: ${path.basename(filePath)} phải là object JSON`);
  checkScheduleShapes(parsed);
  return parsed;
}

function formatIssues(err, prefix = '') {
  return err.issues.map((i) => `${prefix}${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
}

/** Đường dẫn file cấu hình đang dùng: TRENDMIND_CONFIG_PATH nếu đặt, không thì mặc định. */
export function resolveConfigPath(env = process.env) { return env.TRENDMIND_CONFIG_PATH || DEFAULT_CONFIG_PATH; }

export function getSecrets(env = process.env) {
  return { anthropicApiKey: env.ANTHROPIC_API_KEY || undefined, githubToken: env.GITHUB_TOKEN || undefined };
}

export function loadConfig(env, filePath) {
  if (env === undefined) { loadEnvFile(); env = process.env; }
  // TRENDMIND_CONFIG_PATH: cô lập file cấu hình khi test/CLI. Đường dẫn do người dùng chỉ định tường minh mà thiếu/không đọc được => lỗi (chỉ đường dẫn mặc định được phép vắng).
  if (filePath === undefined && env.TRENDMIND_CONFIG_PATH) {
    try { fs.accessSync(env.TRENDMIND_CONFIG_PATH, fs.constants.R_OK); } catch (e) { throw new Error(`Cấu hình không hợp lệ: TRENDMIND_CONFIG_PATH trỏ tới file không đọc được (${e.code ?? e.message}): ${path.basename(env.TRENDMIND_CONFIG_PATH)}`); }
  }
  filePath ??= resolveConfigPath(env);
  const merged = merge(structuredClone(DEFAULTS), readFile(filePath));

  if (env.TRENDMIND_PORT !== undefined && env.TRENDMIND_PORT !== '') {
    const p = Number(env.TRENDMIND_PORT);
    if (!Number.isInteger(p) || p < 1 || p > 65535) throw new Error(`Cấu hình không hợp lệ: TRENDMIND_PORT: phải là số nguyên 1-65535`);
    merged.port = p;
  }
  if (env.TRENDMIND_DATA_DIR) merged.dataDir = env.TRENDMIND_DATA_DIR; // dùng cho test/CLI cô lập
  if (env.TRENDMIND_KNOWLEDGE_DIR) merged.knowledgeDir = env.TRENDMIND_KNOWLEDGE_DIR; // cô lập báo cáo/tài liệu khi test/CLI
  if (env.TRENDMIND_LLM_PROVIDER) {
    if (!['claude-cli', 'anthropic', 'offline'].includes(env.TRENDMIND_LLM_PROVIDER)) {
      throw new Error(`Cấu hình không hợp lệ: TRENDMIND_LLM_PROVIDER: phải là claude-cli | anthropic | offline`);
    }
    merged.llm = { ...merged.llm, provider: env.TRENDMIND_LLM_PROVIDER };
  }

  const r = schema.safeParse(merged);
  if (!r.success) throw new Error(`Cấu hình không hợp lệ: ${formatIssues(r.error)}`);

  const cfg = {
    ...r.data,
    dataDir: path.resolve(ROOT, r.data.dataDir),
    knowledgeDir: path.resolve(ROOT, r.data.knowledgeDir),
    hasAnthropicKey: !!env.ANTHROPIC_API_KEY,
    github: {},
  };
  Object.defineProperty(cfg.github, 'hasToken', { value: !!env.GITHUB_TOKEN, enumerable: true });
  // token truy cập được nhưng không enumerable → không vào JSON.stringify
  Object.defineProperty(cfg.github, 'token', { get: () => env.GITHUB_TOKEN || undefined, enumerable: false });
  return cfg;
}
