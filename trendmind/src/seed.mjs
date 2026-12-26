// Nạp catalog nguồn + dữ liệu demo (mọi bản ghi demo:true, nội dung giữ chỗ). Idempotent.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SEED_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'seed');
const read = (n) => JSON.parse(fs.readFileSync(path.join(SEED_DIR, `${n}.json`), 'utf8'));

// Trả số bản ghi MỚI thêm cho từng loại (lần gọi thứ hai = toàn 0).
export async function loadSeed(repos) {
  const added = { sources: 0, documents: 0, topics: 0, claims: 0 };
  for (const s of read('sources')) {
    if (!repos.sources.get(s.id)) { await repos.sources.upsert(s); added.sources++; }
  }
  for (const t of read('topics')) {
    if (!repos.topics.get(t.id)) { await repos.topics.upsert(t); added.topics++; }
  }
  for (const d of read('documents')) {
    if ((await repos.documents.add(d)).added) added.documents++;
  }
  for (const c of read('claims')) {
    if (repos.claims.byTopic(c.topicId).some((x) => x.id === c.id)) continue;
    await repos.claims.add(c); added.claims++;
  }
  return added;
}
