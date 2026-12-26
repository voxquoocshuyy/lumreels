// Nạp bộ mẫu THẬT (seed/real/*.json: nguồn thật đã kiểm thủ công, mọi bản ghi sample:true, KHÔNG demo) qua repos có validate.
// Idempotent: bản ghi đã có và GIỐNG HỆT thì bỏ qua; khác -> từ chối (không ghi đè dữ liệu người dùng). Script luôn ở 'draft'.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MANUAL_SOURCE } from './collectors/manual.mjs';
import { validateClaims } from './research/evidence.mjs';

export const REAL_SEED_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'seed', 'real');
const read = (n, dir) => JSON.parse(fs.readFileSync(path.join(dir, `${n}.json`), 'utf8'));
const same = (a, b) => JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));
function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])]));
  return v;
}
// Bản ghi lưu có thể thêm trường mặc định (schemaVersion...): so sánh trên các khoá có trong seed.
const covers = (stored, seed) => Object.keys(seed).every((k) => same(stored?.[k], seed[k]));
const conflict = (what, id) => new Error(`seed --real: ${what} "${id}" đã tồn tại và khác bản mẫu; không ghi đè (xoá/đổi tên bản ghi cũ nếu muốn nạp lại)`);

export async function loadRealSeed(repos, dir = REAL_SEED_DIR) {
  const added = { sources: 0, documents: 0, topics: 0, claims: 0, ideas: 0, scripts: 0 };
  const docs = read('documents', dir); const claims = read('claims', dir); const topics = read('topics', dir);
  const ideas = read('ideas', dir); const scripts = read('scripts', dir);
  for (const r of [...docs, ...claims, ...topics, ...ideas, ...scripts]) {
    if (r.demo === true || r.sample !== true) throw new Error(`seed --real: bản ghi ${r.id} phải có sample:true và không demo`);
    if (r.approvedBy !== undefined || r.approvedAt !== undefined || ['approved', 'exported'].includes(r.status)) throw new Error(`seed --real: ${r.id} không được mang dấu duyệt/status duyệt`);
  }
  // Kiểm lại bằng chính validateClaims (quote phải là chuỗi con của title+excerpt) trước khi ghi bất cứ thứ gì.
  const byId = new Map(docs.map((d) => [d.id, d]));
  const v = validateClaims(claims.map((c) => ({ text: c.text, kind: c.kind, confidence: c.confidence, evidence: c.evidence })), { documents: { get: (i) => byId.get(i) ?? null } });
  if (v.rejected.length) throw new Error(`seed --real: ${v.rejected.length} claim không qua validateClaims (${v.rejected[0].reason})`);

  // Kiểm xung đột TRƯỚC khi ghi để lỗi không để lại trạng thái nạp dở.
  for (const t of topics) { const cur = repos.topics.get(t.id); if (cur && !covers(cur, t)) throw conflict('chủ đề', t.id); }
  for (const d of docs) { const cur = repos.documents.get(d.id) ?? repos.documents.findByUrl(d.url); if (cur && !(cur.id === d.id && covers(cur, d))) throw conflict('tài liệu', d.id); }
  const allClaims = new Map(repos.claims.list().map((x) => [x.id, x])); // khoá theo id trên MỌI topic
  for (const c of claims) { const cur = allClaims.get(c.id); if (cur && !covers(cur, c)) throw conflict('claim', c.id); }
  for (const i of ideas) { const cur = repos.ideas.get(i.id); if (cur && !covers({ ...cur, status: i.status }, i)) throw conflict('ý tưởng', i.id); }
  for (const s of scripts) { const cur = repos.scripts.get(s.id); if (cur && !covers(cur, { ...s, status: cur.status, updatedAt: cur.updatedAt })) throw conflict('script', s.id); }

  if (!repos.sources.get(MANUAL_SOURCE.id)) { await repos.sources.upsert(MANUAL_SOURCE); added.sources++; }
  for (const t of topics) if (!repos.topics.get(t.id)) { await repos.topics.upsert(t); added.topics++; }
  for (const d of docs) if (!repos.documents.get(d.id)) { if ((await repos.documents.add(d)).added) added.documents++; }
  for (const c of claims) if (!allClaims.has(c.id)) { await repos.claims.add(c); added.claims++; }
  for (const i of ideas) if (!repos.ideas.get(i.id)) { await repos.ideas.upsert(i); added.ideas++; }
  for (const s of scripts) if (!repos.scripts.get(s.id)) { await repos.scripts.upsert(s); added.scripts++; }
  return added;
}
