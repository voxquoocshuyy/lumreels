// Nhận diện địa chỉ nội bộ (chống SSRF). Chuẩn hoá qua WHATWG URL nên các dạng thập phân/hex/bát phân của IPv4
// (vd. 2130706433, 0x7f.1, 0177.0.0.1) đã thành dạng chấm khi vào đây. Không phân giải DNS: tên công khai trỏ về IP nội bộ
// (DNS rebinding) KHÔNG bị chặn ở lớp này.
function v4Private(a, b) {
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

function parseV6(h) {
  const parts = h.split('::');
  if (parts.length > 2) return null;
  const toGroups = (s) => (s === '' ? [] : s.split(':'));
  const head = toGroups(parts[0]); const tail = parts.length === 2 ? toGroups(parts[1]) : [];
  const fill = 8 - head.length - tail.length;
  if ((parts.length === 1 && fill !== 0) || fill < 0) return null;
  const groups = [...head, ...Array(parts.length === 2 ? fill : 0).fill('0'), ...tail].map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN));
  return groups.length === 8 && groups.every(Number.isInteger) ? groups : null;
}

export function isPrivateHost(hostname) {
  let h = String(hostname ?? '').trim().toLowerCase();
  if (!h) return true; // không xác định được => coi là không an toàn
  try { h = new URL(`http://${h.includes(':') && !h.startsWith('[') ? `[${h}]` : h}`).hostname; } catch { return true; }
  h = h.replace(/\.$/, '');
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true;
  const m4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (m4) return v4Private(Number(m4[1]), Number(m4[2]));
  if (h.startsWith('[') && h.endsWith(']')) {
    const g = parseV6(h.slice(1, -1));
    if (!g) return true;
    if (g.every((x) => x === 0) || (g.slice(0, 7).every((x) => x === 0) && g[7] === 1)) return true; // :: và ::1
    if ((g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xffc0) === 0xfe80) return true; // fc00::/7, fe80::/10
    const mapped = g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff;
    const compat = g.slice(0, 6).every((x) => x === 0);
    if (mapped || compat) return v4Private(g[6] >> 8, g[6] & 0xff);
  }
  return false;
}
