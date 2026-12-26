// Neutraliser dùng chung cho báo cáo Markdown sinh tự động: mọi chuỗi ngoại lai (tiêu đề, tên nguồn, lỗi, nhãn...) đi qua safe().
import { oneLine } from '../kb/render.mjs';

const MAX = 200;
// ký tự điều khiển (trừ khoảng trắng được oneLine xử lý), zero-width, bidi
const STRIP = /[\u0000-\u0008\u000e-\u001f\u007f\u034f\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;

export function safe(v, max = MAX) {
  let t = oneLine(String(v ?? '').replace(STRIP, ''));
  const cps = Array.from(t); // cắt theo code point: không để lại surrogate lẻ
  if (cps.length > max) t = `${cps.slice(0, max).join('')}…`;
  t = t.replace(/[\\[\]()<>|`]/g, (c) => `\\${c}`); // văn bản thuần: không link, thẻ HTML, ô bảng, code
  return t.replace(/^([#=\-+*>~_]|\d+[.)])/, '\\$1'); // đầu dòng: heading/setext/gạch/bullet/trích dẫn
}

/** Chốt chặn: tập heading ATX phải đúng bằng expected; cấm setext, thẻ <h?>, hàng rào code, ký tự xuống dòng lạ. */
export function assertHeadings(markdown, expected) {
  if (/[\r\u2028\u2029\u0085]/.test(markdown) || /^ {0,3}(?:=+|-+)\s*$/m.test(markdown) || /^\s*<\/?h[1-6][\s>]/im.test(markdown) || /^ {0,3}(```|~~~)/m.test(markdown)) throw new Error('báo cáo: cấu trúc Markdown bị thay đổi (setext/HTML/hàng rào/xuống dòng lạ)');
  const got = markdown.split('\n').filter((l) => /^ {0,3}#{1,6}(\s|$)/.test(l));
  if (got.length !== expected.length || got.some((g, i) => g !== expected[i])) throw new Error('báo cáo: heading bị thay đổi (nghi ngờ tiêm markdown)');
}
