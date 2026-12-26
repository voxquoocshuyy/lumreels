// Nhập chỉ số: CSV (nhiều dòng) và nhập tay (một dòng) đi qua CÙNG buildMetric + MetricSchema + khoá chống trùng
// (publicationId, platform, capturedAt). Lịch sử chỉ thêm: cùng khoá khác giá trị là 'conflict', không ghi đè.
import { parseMetricsCsv, buildMetric } from './csv.mjs';

export class MetricError extends Error {
  constructor(code, message, extra = {}) { super(message); this.name = 'MetricError'; this.code = code; Object.assign(this, extra); }
}

const byLine = (a, b) => a.line - b.line;

/** importMetricsCsv(repos, text) -> { imported, skipped, errors: {line, code, message}[], warnings }. Ném CsvLimitError khi vượt giới hạn. */
export async function importMetricsCsv(repos, text) {
  const parsed = parseMetricsCsv(text);
  const errors = parsed.errors.map((e) => ({ line: e.line, code: 'invalid_row', message: e.message }));
  const good = []; const lines = [];
  parsed.rows.forEach((m, i) => {
    const line = parsed.lines[i];
    const pub = repos.publications.get(m.publicationId);
    if (!pub) { errors.push({ line, code: 'unknown_publication', message: 'publicationId không tồn tại (hãy ghi nhận bài đã đăng trước)' }); return; }
    if (pub.platform !== m.platform) { errors.push({ line, code: 'platform_mismatch', message: `platform không khớp bài đăng (bài đăng ở ${pub.platform})` }); return; }
    good.push(m); lines.push(line);
  });
  let imported = 0; let skipped = 0;
  const results = good.length ? await repos.metrics.appendUnique(good) : [];
  results.forEach((r, i) => {
    if (r.status === 'added') imported++;
    else if (r.status === 'duplicate') skipped++;
    else errors.push({ line: lines[i], code: 'conflict', message: 'đã có dòng cùng (publicationId, platform, capturedAt) nhưng khác giá trị; lịch sử chỉ thêm nên không ghi đè' });
  });
  return { imported, skipped, errors: errors.sort(byLine), warnings: parsed.warnings };
}

/** submitMetric(repos, raw) -> { status: 'added'|'duplicate', metric }. Ném MetricError(code: invalid | unknown_publication | platform_mismatch | conflict). */
export async function submitMetric(repos, raw) {
  const r = buildMetric(raw ?? {}, 'manual');
  if (r.errors) throw new MetricError('invalid', r.errors.join('; '), { issues: r.errors });
  const pub = repos.publications.get(r.metric.publicationId);
  if (!pub) throw new MetricError('unknown_publication', 'Không tìm thấy bài đăng');
  if (pub.platform !== r.metric.platform) throw new MetricError('platform_mismatch', `platform không khớp bài đăng (bài đăng ở ${pub.platform})`);
  const [res] = await repos.metrics.appendUnique([r.metric]);
  if (res.status === 'conflict') throw new MetricError('conflict', 'Đã có dòng cùng (publicationId, platform, capturedAt) nhưng khác giá trị; lịch sử chỉ thêm nên không ghi đè');
  return { status: res.status, metric: r.metric };
}
