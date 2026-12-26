// Collector interface + runCollector (ingest). RawItem: {url,title,publisher?,author?,publishedAt:string|null,updatedAt:string|null,excerpt?,metrics?,raw?}
// Collector: {id, kind, fetch(ctx): AsyncIterable<RawItem>}; ctx = {http, repos, now}.
import crypto from 'node:crypto';
import { canonicalUrl, redactUrl, redactText } from '../util/url.mjs';
import { parseDate, contentHash } from '../util/dates.mjs';
import { log } from '../util/log.mjs';
import { DocumentSchema } from '../storage/schemas.mjs';

const isHttp = (u) => { try { const p = new URL(u).protocol; return p === 'http:' || p === 'https:'; } catch { return false; } };
const ERR_MAX = 300;
const errText = (e) => redactText(String(e?.message ?? e)).slice(0, ERR_MAX);
const newRunId = () => `run_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;

function toDocument(item, sourceId, retrievedAt) {
  if (!item || typeof item !== 'object') throw new Error('item không phải object');
  if (typeof item.url !== 'string' || !isHttp(item.url)) throw new Error('URL thiếu hoặc không phải http(s)');
  if (typeof item.title !== 'string' || !item.title.trim()) throw new Error('thiếu title');
  const doc = {
    sourceId, url: item.url, canonicalUrl: canonicalUrl(item.url), title: item.title.trim(),
    publishedAt: parseDate(item.publishedAt), updatedAt: parseDate(item.updatedAt), // KHÔNG thay bằng retrievedAt
    retrievedAt, topicIds: [],
  };
  if (item.publisher) doc.publisher = item.publisher;
  if (item.author) doc.author = item.author;
  if (item.excerpt) doc.excerpt = item.excerpt;
  if (item.metrics && typeof item.metrics === 'object') doc.metrics = { ...item.metrics };
  // gồm canonicalUrl để dedupe theo hash chỉ gộp bản trùng thật (cùng tiêu đề khác URL vẫn là hai bài)
  doc.contentHash = contentHash(`${doc.canonicalUrl}\n${doc.title}\n${doc.excerpt ?? ''}`);
  const r = DocumentSchema.omit({ id: true }).safeParse(doc);
  if (!r.success) throw new Error(r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  return doc;
}

// Không bao giờ throw: mọi lỗi (kể cả ghi trạng thái) trả về qua result.error.
export async function runCollector(collector, ctx = {}) {
  try { return await runCollectorInner(collector, ctx); } catch (e) {
    log('error', 'runCollector lỗi ngoài dự kiến', { sourceId: collector?.id, reason: errText(e) });
    return { fetched: 0, added: 0, duplicates: 0, skipped: 0, error: errText(e), status: 'error' };
  }
}

async function runCollectorInner(collector, { repos, http, now } = {}) {
  const nowIso = parseDate(typeof now === 'function' ? now() : now) ?? new Date().toISOString();
  const jobName = `collect:${collector.id}`;
  const result = { fetched: 0, added: 0, duplicates: 0, skipped: 0 };
  const writeRun = async (status, error) => { try { await writeRunRaw(status, error); } catch (e) { log('error', 'không ghi được JobRun', { sourceId: collector.id, reason: errText(e) }); result.error ??= `state write failed: ${errText(e)}`; } };
  const writeRunRaw = (status, error) => repos.runs.append({
    id: newRunId(), job: jobName, startedAt: nowIso, finishedAt: parseDate(typeof now === 'function' ? now() : now) ?? nowIso,
    status, stats: { ...result }, ...(error ? { error } : {}),
  });

  const source = repos.sources.get(collector.id);
  if (!source) { // không bịa source
    result.error = 'unknown source';
    await writeRun('error', result.error);
    result.status = 'error';
    return result;
  }

  const saveSource = async (rec) => { try { await repos.sources.upsert(rec); } catch (e) { log('error', 'không cập nhật được source', { sourceId: collector.id, reason: errText(e) }); result.error ??= `state write failed: ${errText(e)}`; } };

  try {
    const report = (info) => { if (info && typeof info === 'object') Object.assign(result, info); }; // collector báo thêm (vd. truncated)
    for await (const item of collector.fetch({ http, repos, now: nowIso, report })) {
      result.fetched++;
      let doc;
      try { doc = toDocument(item, collector.id, nowIso); } catch (e) {
        result.skipped++;
        log('warn', 'bỏ qua item không hợp lệ', { sourceId: collector.id, reason: redactText(e.message).slice(0, ERR_MAX), url: typeof item?.url === 'string' ? redactUrl(item.url) : null });
        continue;
      }
      const r = await repos.documents.add(doc); // lỗi ghi đĩa => lỗi collector, không nuốt
      if (r.added) result.added++; else result.duplicates++;
    }
  } catch (e) {
    result.error = errText(e);
    if (e?.partial === true) result.collectorPartial = true; // collector tự khai "lỗi nhẹ" (vd. feed parse ra 0 item)
  }

  // Trạng thái run tính SAU khi ghi source: ghi source lỗi (state write failed) cũng làm run không còn 'ok'.
  const hadError = !!result.error;
  if (hadError) {
    await saveSource({ ...source, lastError: result.error, failCount: (source.failCount ?? 0) + 1 });
    log('warn', 'collector lỗi', { sourceId: collector.id, reason: result.error });
  } else {
    await saveSource({ ...source, lastOkAt: nowIso, lastError: null, failCount: 0 });
  }
  const partialFlag = result.collectorPartial === true;
  delete result.collectorPartial;
  const status = !result.error ? 'ok' : (!hadError || result.fetched > 0 || partialFlag) ? 'partial' : 'error';
  await writeRun(status, result.error);
  result.status = status;
  return result;
}
