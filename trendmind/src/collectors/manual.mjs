// Nhập tay một bài viết/link vào kho. Nguồn 'manual' tạo tự động (tier 3, đã xác minh vì do người dùng nhập).
import { parseDate } from '../util/dates.mjs';

export const MANUAL_SOURCE = { id: 'manual', type: 'manual', name: 'Nhập tay', url: 'manual:', tier: 3, enabled: true, verified: true, failCount: 0 };

export async function addManualItem(repos, { url, title, note, publishedAt } = {}) {
  let u;
  try { u = new URL(String(url).trim()); } catch { throw new Error('URL không hợp lệ'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('URL phải là http(s)');
  if (typeof title !== 'string' || !title.trim()) throw new Error('thiếu title');
  if (!repos.sources.get(MANUAL_SOURCE.id)) await repos.sources.upsert({ ...MANUAL_SOURCE });
  const doc = {
    sourceId: MANUAL_SOURCE.id, url: u.toString(), title: title.trim(),
    publishedAt: parseDate(publishedAt), updatedAt: null, retrievedAt: new Date().toISOString(), topicIds: [],
  };
  if (note && String(note).trim()) doc.excerpt = String(note).trim().slice(0, 500);
  return repos.documents.add(doc); // {added, id}
}
