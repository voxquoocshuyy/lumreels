// Chuẩn hoá URL để khử trùng lặp: ép https, bỏ www., bỏ utm_*/fbclid/gclid, sắp xếp query, bỏ #, bỏ "/" cuối.
const TRACKING = /^(utm_|fbclid$|gclid$)/i;

export function canonicalUrl(u) {
  let url;
  try { url = new URL(String(u).trim()); } catch { throw new Error(`canonicalUrl: URL không hợp lệ: ${String(u).slice(0, 200)}`); }
  url.protocol = 'https:';
  url.hash = '';
  url.hostname = url.hostname.replace(/^www\./i, '');
  if (url.port === '443' || url.port === '80') url.port = '';
  const kept = [...url.searchParams.entries()].filter(([k]) => !TRACKING.test(k));
  kept.sort(([a, av], [b, bv]) => (a < b ? -1 : a > b ? 1 : av < bv ? -1 : av > bv ? 1 : 0));
  url.search = '';
  for (const [k, v] of kept) url.searchParams.append(k, v);
  if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, '') || '/';
  return url.toString();
}

// Che URL trước khi đưa vào lỗi/log: bỏ userinfo, query, fragment; giữ origin + path.
export function redactUrl(u) {
  try { const p = new URL(String(u).trim()); return `${p.origin === 'null' ? `${p.protocol}` : p.origin}${p.pathname}`; } catch { return '[url không hợp lệ]'; }
}
// Che mọi URL trong một đoạn văn bản (thông điệp lỗi).
export function redactText(s) {
  return String(s).replace(/[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^\s"'<>]+/g, (m) => redactUrl(m));
}
