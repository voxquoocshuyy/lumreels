#!/usr/bin/env node
// Chấm tiềm năng lan truyền của kịch bản tại thời điểm hiện tại.
//   node tools/viral/cli.mjs score   <brief.json>        chấm, thoát 1 nếu chưa đạt
//   node tools/viral/cli.mjs gate    <brief.json>        như score, thêm: từ chối kết quả quá hạn
//   node tools/viral/cli.mjs hn      "<từ khoá>" [ngày]  tín hiệu từ Hacker News (API công khai)
//   node tools/viral/cli.mjs report  [24h|7d|28d]        kết quả theo format, trụ cột, độ dài; cảnh báo lặp khung
//   node tools/viral/cli.mjs youtube <id,id,...>         lượt xem qua YouTube Data API (cần YOUTUBE_API_KEY)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { score, stale, velocity } from './score.mjs';
import { parseCsv, report, variety } from './track.mjs';

const [cmd, arg, extra] = process.argv.slice(2), die = (m) => { console.error(`LỖI: ${m}`); process.exit(1); };
const get = async (u) => { const r = await fetch(u, { signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); };
const NAME = { demand: 'Nhu cầu hiện tại', fresh: 'Độ mới', gap: 'Khoảng trống', hook: 'Hook', retention: 'Giữ chân', interact: 'Tương tác', fit: 'Hợp người xem' };
try {
  if (cmd === 'score' || cmd === 'gate') {
    const b = JSON.parse(fs.readFileSync(arg ?? die('thiếu brief.json'), 'utf8')), old = cmd === 'gate' ? stale(b) : null, r = score(b); if (old) die(old);
    console.log(`${r.pass ? 'ĐẠT' : 'CHƯA ĐẠT'} ${r.total}/100 (ngưỡng ${r.threshold}), ${r.words} từ, khoảng ${r.seconds} giây; chủ đề ${r.half.topic}/50, kịch bản ${r.half.script}/50`);
    for (const [k, x] of Object.entries(r.parts)) console.log(`  ${NAME[k].padEnd(17)} ${String(x.points).padStart(5)}/${x.max}  ${x.why}`);
    r.hard.forEach((h) => console.log(`  LỖI CỨNG: ${h}`)); r.fix.forEach((f) => console.log(`  Sửa ${NAME[f.part]} (mất ${f.lost}): ${f.tip}`)); if (!r.pass) process.exitCode = 1;
  } else if (cmd === 'hn') {
    const since = Math.floor(Date.now() / 1000) - Number(extra ?? 7) * 86400, j = await get(`https://hn.algolia.com/api/v1/search?tags=story&query=${encodeURIComponent(arg ?? '')}&numericFilters=${encodeURIComponent(`created_at_i>${since}`)}`);
    j.hits.sort((a, z) => z.points - a.points).slice(0, 12).forEach((h) => console.log(`${h.points} điểm, ${h.num_comments} bình luận | ${h.created_at.slice(0, 16)} | ${h.title} | ${h.url ?? ''}`));
  } else if (cmd === 'youtube') {
    const key = process.env.YOUTUBE_API_KEY; if (!key) die('chưa có YOUTUBE_API_KEY. Xem lượt xem bằng mắt trong trình duyệt rồi điền vào signals, không cào trang YouTube');
    const j = await get(`https://www.googleapis.com/youtube/v3/videos?part=snippet,statistics&id=${encodeURIComponent(arg ?? '')}&key=${key}`).catch((e) => die(`YouTube Data API: ${e.message}`)), checkedAt = new Date().toISOString();
    const out = j.items.map((i) => ({ url: `https://www.youtube.com/watch?v=${i.id}`, title: i.snippet.title, publishedAt: i.snippet.publishedAt, checkedAt, views: Number(i.statistics.viewCount ?? 0) })); console.log(JSON.stringify(out.map((s) => ({ ...s, perHour: Math.round(velocity(s)) })), null, 1));
  } else if (cmd === 'report') {
    const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'docs', 'trendmind', 'videos'), rd = (f) => { const p = path.join(dir, f); if (!fs.existsSync(p)) die(`chưa có ${p}: sổ này chỉ nằm trên máy của chủ kênh`); return parseCsv(fs.readFileSync(p, 'utf8')); };
    const vs = rd('so-video.csv'), r = report(vs, rd('so-chi-so.csv'), arg ?? '7d'), f = (x, u = '') => (x === null ? '-' : `${Math.round(x * 10) / 10}${u}`);
    console.log(`Mốc ${r.moc}: có số đo của ${r.measured}/${r.total} video. Số là trung vị; ngưỡng tự đặt, không phải chuẩn YouTube.`);
    r.groups.forEach((g) => console.log(`  ${g.by} ${g.key}: ${g.n} video, ${f(g.views)} lượt xem, dừng xem ${f(g.viewed, '%')}, xem TB ${f(g.apv, '%')}, ${f(g.subsPer1k)} đăng ký/1.000 -> ${g.verdict}`));
    variety(vs).forEach((w) => console.log(`  LẶP: ${w}`));
  } else die('dùng: node tools/viral/cli.mjs <score|gate|report|hn|youtube> ...');
} catch (e) { die(e.message); }
