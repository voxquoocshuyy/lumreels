// Phân tích hiệu suất. Quy tắc (cố định, có ghi chú):
// - Mỗi publication lấy dòng MỚI NHẤT (capturedAt lớn nhất; hoà thì dòng ghi sau) của (publicationId, platform) làm snapshot xếp hạng.
// - sampleSize = số publication có ít nhất một dòng chỉ số. Dòng của publication lạ/sai platform bị bỏ (cảnh báo orphan_metrics).
// - Điểm composite của một publication = trung bình của các giá trị CÓ SẴN trong {retention, completionRate} (đều 0..1).
//   Không có cả hai -> composite null (không tính 0). Nhóm xếp theo trung bình composite (bỏ null); nhóm không có composite
//   xếp sau và dùng trung bình views làm phụ.
// - Mọi trung bình bỏ qua null; mẫu rỗng -> null (không bao giờ NaN/Infinity). Làm tròn 4 chữ số.
// - bestDuration: nhóm durationS (30|45|60, theo Publication.durationS) có completionRate trung bình cao nhất, chỉ xét nhóm có
//   >= MIN_DURATION_GROUP (2) publication có completionRate; hoà (chênh < 1e-9) -> null + 'duration_tie'; không nhóm nào đủ -> null + 'no_duration_group'.
// - demo: mọi publication đóng góp đều demo -> demo:true; lẫn -> cảnh báo 'includes_demo'.
import { PLATFORMS } from '../storage/schemas.mjs';

export const DURATIONS = [30, 45, 60];
export const MIN_DURATION_GROUP = 2;
const TOP_N = 5;

const round = (v) => (v === null ? null : Math.round(v * 10000) / 10000);
function mean(xs) {
  const v = xs.filter((x) => typeof x === 'number' && Number.isFinite(x));
  return v.length ? round(v.reduce((a, b) => a + b, 0) / v.length) : null;
}
const composite = (m) => mean([m.retention, m.completionRate]);
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);

function rank(groups) {
  return groups.sort((a, b) => {
    if ((a.score !== null) !== (b.score !== null)) return a.score !== null ? -1 : 1;
    if (a.score !== b.score) return b.score - a.score;
    if ((a.meanViews ?? -1) !== (b.meanViews ?? -1)) return (b.meanViews ?? -1) - (a.meanViews ?? -1);
    return String(a.label).localeCompare(String(b.label));
  }).slice(0, TOP_N);
}

// items: [{key, label, snap}] -> nhóm {key,label,score,meanViews,basedOnN (số bài có composite), publications}
function group(items) {
  const m = new Map();
  for (const it of items) { if (!m.has(it.key)) m.set(it.key, { key: it.key, label: it.label, snaps: [] }); m.get(it.key).snaps.push(it.snap); }
  return rank([...m.values()].map((g) => {
    const scores = g.snaps.map(composite);
    return { key: g.key, label: g.label, score: mean(scores), meanViews: mean(g.snaps.map((s) => s.views)), basedOnN: scores.filter((s) => s !== null).length, publications: g.snaps.length };
  }));
}

/** analyze(metrics, publications, scripts, {minSample=5, topics=[], ideas=[]}) -> AnalyticsReport */
export function analyze(metrics = [], publications = [], scripts = [], { minSample = 5, topics = [], ideas = [] } = {}) {
  const warnings = [];
  const pubById = new Map(publications.map((p) => [p.id, p]));
  const scriptById = new Map(scripts.map((s) => [s.id, s]));
  const topicById = new Map(topics.map((t) => [t.id, t]));
  const ideaById = new Map(ideas.map((i) => [i.id, i]));
  const latest = new Map(); let orphan = false;
  for (const m of metrics) {
    const p = pubById.get(m.publicationId);
    if (!p || p.platform !== m.platform) { orphan = true; continue; }
    const cur = latest.get(p.id);
    if (!cur || m.capturedAt >= cur.capturedAt) latest.set(p.id, m);
  }
  if (orphan) warnings.push('orphan_metrics');
  const entries = [...latest].map(([id, snap]) => ({ pub: pubById.get(id), snap, script: scriptById.get(pubById.get(id).scriptId) ?? null }));
  const sampleSize = entries.length;
  const base = { topTopics: [], topHooks: [], topAngles: [], bestDuration: null, durationGroups: [], platformDiff: [], sampleSize, minSample, warnings, demo: false };
  if (!sampleSize) { warnings.push('no_data'); return base; }
  if (sampleSize < minSample) warnings.push('insufficient_data');

  const demoN = entries.filter((e) => e.pub.demo === true).length;
  base.demo = demoN === sampleSize;
  if (demoN > 0 && demoN < sampleSize) warnings.push('includes_demo');

  base.topTopics = group(entries.filter((e) => e.script?.topicId).map((e) => ({ key: e.script.topicId, label: topicById.get(e.script.topicId)?.title ?? e.script.topicId, snap: e.snap })));
  const angleOf = (e) => (e.script?.ideaId ? ideaById.get(e.script.ideaId)?.angle : null) ?? e.script?.angle ?? null;
  base.topAngles = group(entries.filter((e) => angleOf(e)).map((e) => ({ key: angleOf(e), label: angleOf(e), snap: e.snap })));
  base.topHooks = group(entries.filter((e) => e.script?.hook3s).map((e) => ({ key: e.script.id, label: e.script.id, snap: e.snap })))
    .map(({ key, score, meanViews, basedOnN, publications: n }) => ({ scriptId: key, hook: scriptById.get(key).hook3s, score, meanViews, basedOnN, publications: n }));

  base.durationGroups = DURATIONS.map((d) => {
    const es = entries.filter((e) => e.pub.durationS === d);
    const cr = es.map((e) => num(e.snap.completionRate)).filter((x) => x !== null);
    return { durationS: d, publications: es.length, basedOnN: cr.length, meanCompletionRate: mean(cr) };
  }).filter((g) => g.publications > 0);
  const eligible = base.durationGroups.filter((g) => g.basedOnN >= MIN_DURATION_GROUP).sort((a, b) => b.meanCompletionRate - a.meanCompletionRate);
  if (!eligible.length) warnings.push('no_duration_group');
  else if (eligible.length > 1 && Math.abs(eligible[0].meanCompletionRate - eligible[1].meanCompletionRate) < 1e-9) warnings.push('duration_tie');
  else base.bestDuration = eligible[0].durationS;

  base.platformDiff = PLATFORMS.map((platform) => {
    const es = entries.filter((e) => e.pub.platform === platform);
    return { platform, n: es.length, meanViews: mean(es.map((e) => num(e.snap.views))), meanRetention: mean(es.map((e) => num(e.snap.retention))), meanCompletionRate: mean(es.map((e) => num(e.snap.completionRate))) };
  }).filter((p) => p.n > 0);
  return base;
}
