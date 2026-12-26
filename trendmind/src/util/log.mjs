// Log JSON một dòng ra stderr. Che khoá/token: theo tên trường và theo mẫu giá trị. KHÔNG in giá trị khoá.
const SENSITIVE_KEY = /key|token|secret|password|authorization/i;
const SECRET_VALUE = /\b(sk-[A-Za-z0-9_-]{6,}|gh[pousr]_[A-Za-z0-9_]{6,}|github_pat_[A-Za-z0-9_]{6,})/g;
const LEVELS = ['debug', 'info', 'warn', 'error'];

function scrubString(s) { return s.replace(SECRET_VALUE, '[REDACTED]'); }

function scrub(v, depth = 0) {
  if (typeof v === 'string') return scrubString(v);
  if (v === null || typeof v !== 'object') return v;
  if (depth > 4) return '[…]';
  if (v instanceof Error) return scrubString(v.message);
  if (Array.isArray(v)) return v.map((x) => scrub(x, depth + 1));
  const out = {};
  for (const [k, val] of Object.entries(v)) out[k] = SENSITIVE_KEY.test(k) ? '[REDACTED]' : scrub(val, depth + 1);
  return out;
}

export function log(level, msg, meta) {
  if (!LEVELS.includes(level)) level = 'info';
  const rec = { ts: new Date().toISOString(), level, msg: scrubString(String(msg)) };
  if (meta !== undefined) rec.meta = scrub(meta);
  process.stderr.write(JSON.stringify(rec) + '\n');
}
