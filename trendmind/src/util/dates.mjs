import crypto from 'node:crypto';

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
const ZONES = { gmt: 0, ut: 0, utc: 0, z: 0, est: -300, edt: -240, cst: -360, cdt: -300, mst: -420, mdt: -360, pst: -480, pdt: -420 };
const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}(?::?\d{2})?)?)?$/i;
const RFC = /^(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+)?(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(GMT|UTC|UT|Z|EST|EDT|CST|CDT|MST|MDT|PST|PDT|[+-]\d{4})?$/i;

// Dựng UTC ms, kiểm tra tròn (không cho 30/02, 25:00...). offsetMin: phút lệch so với UTC của giờ cục bộ.
function build(y, mo, d, h, mi, s, ms, offsetMin) {
  if (mo < 0 || mo > 11 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
  const t = Date.UTC(y, mo, d, h, mi, s, ms);
  const c = new Date(t);
  if (c.getUTCFullYear() !== y || c.getUTCMonth() !== mo || c.getUTCDate() !== d) return null;
  return t - offsetMin * 60000;
}
const offMin = (z) => { const m = /^([+-])(\d{2}):?(\d{2})?$/.exec(z); return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0)) : null; };

// Chặt chẽ: chỉ nhận ISO 8601 (ngày hoặc ngày giờ, Z/offset tuỳ chọn; thiếu offset coi là UTC), RFC 822/2822 (năm 4 chữ số),
// Date, hoặc số ms. Mọi thứ khác (vd "12", "Item 5", "abc 2020") => null, không bịa ngày.
export function parseDate(v) {
  if (v === null || v === undefined || v === '') return null;
  let t = null;
  if (v instanceof Date) t = v.getTime();
  else if (typeof v === 'number') t = v;
  else if (typeof v === 'string') {
    const s = v.trim();
    let m;
    if ((m = ISO.exec(s))) {
      const off = m[8] && m[8].toUpperCase() !== 'Z' ? offMin(m[8]) : 0;
      if (off !== null) t = build(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0), Math.floor(+`0.${m[7] ?? 0}` * 1000), off);
    } else if ((m = RFC.exec(s))) {
      const mo = MONTHS[m[2].toLowerCase()];
      const z = m[7] ?? 'GMT';
      const off = /^[+-]/.test(z) ? offMin(z) : ZONES[z.toLowerCase()];
      if (mo !== undefined && off !== undefined && off !== null) t = build(+m[3], mo, +m[1], +m[4], +m[5], +(m[6] ?? 0), 0, off);
    }
  }
  if (t === null || !Number.isFinite(t)) return null;
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function contentHash(text) {
  return crypto.createHash('sha256').update(String(text)).digest('hex');
}
