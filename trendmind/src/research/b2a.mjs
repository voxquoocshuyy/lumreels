// Quy tắc agent-economy: mệnh đề thị trường B2A / thương mại agent là lĩnh vực còn rất non, dễ bị thổi phồng.
// Mọi workflow sinh claim đều đi qua cùng một bộ quy tắc (thực thi bằng code):
//   - topic.category === 'agent-economy': áp cho MỌI claim, KHÔNG kiểm từ khoá (kiểm từ khoá là lỗ hổng: dễ lách bằng chính tả).
//     CHI PHÍ được chấp nhận: sự thật có thật trong chủ đề agent-economy cũng bị hạ xuống 'opinion' (CLAUDE.md: B2A/kinh tế
//     agent là giả thuyết);
//   - topic thuộc category khác: chỉ áp khi text claim hoặc một quote khớp B2A_TERMS (đã chuẩn hoá chống lách);
//   - kind cần evidence mà không có evidence -> ép 'hypothesis';
//   - có evidence hợp lệ: verified_fact / independent_research bị hạ xuống 'opinion'
//     (company_announcement, opinion giữ nguyên; inference, prediction, hypothesis giữ nguyên);
//   - mọi lần hạ cấp ghi `downgradedFrom` trên claim và được đếm trong stats của JobRun.
import { EVIDENCE_REQUIRED_KINDS } from '../storage/schemas.mjs';

/** Thuật ngữ nhận diện B2A / thương mại agent (không phân biệt hoa thường; khoảng trắng/gạch nối/_/. tương đương; số nhiều "s" được chấp nhận). */
export const B2A_TERMS = [
  'b2a', 'a2a', 'b2b2a', 'business-to-agent', 'agent-to-agent', 'agent-to-agent commerce', 'machine-to-machine',
  'machine payment', 'machine customer', 'agent commerce', 'agentic commerce', 'agentic payment', 'agent payment',
  'agent marketplace', 'agent economy', 'agentic checkout', 'agent-led commerce', 'on behalf of consumers',
  'autonomous buyer', 'ai buyer', 'agentic shopping', 'x402',
  'thị trường agent', 'kinh tế agent', 'máy mua', 'agent mua', 'agent thanh toán', 'ai mua hàng',
];

import { foldForMatch } from '../util/fold.mjs';
export { foldForMatch };

const esc = (k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Thuật ngữ ngắn chỉ gồm chữ+số (b2a, a2a, x402): cho phép phân tách tuỳ ý giữa các ký tự ("b-2-a", "b 2 a").
const termRe = (t) => {
  const f = foldForMatch(t);
  const src = /^[a-z0-9]{1,6}$/.test(f) ? [...f].map(esc).join('[\\s-]*') : f.split(/[ -]/).map(esc).join('[\\s-]+');
  return new RegExp(`(?<![\\p{L}\\p{N}])${src}s?(?![\\p{L}\\p{N}])`, 'u');
};
const TERM_RES = B2A_TERMS.map(termRe);
export const mentionsB2A = (text) => { const t = foldForMatch(text); return TERM_RES.some((re) => re.test(t)); };

export const isAgentEconomy = (topic) => topic?.category === 'agent-economy';
// Đường theo từ khoá (topic KHÔNG phải agent-economy): text claim hoặc bất kỳ quote nào chứa thuật ngữ.
const termHit = (c) => mentionsB2A(c.text) || (c.evidence ?? []).some((e) => mentionsB2A(e.quote));
const applies = (topic, c) => isAgentEconomy(topic) || termHit(c);

/** Trước validate: kind cần evidence mà không có evidence -> hypothesis (thay vì bị từ chối). */
export function preAgentEconomy(topic, c) {
  if ((c.evidence ?? []).length > 0 || !EVIDENCE_REQUIRED_KINDS.includes(c.kind) || !applies(topic, c)) return c;
  return { ...c, kind: 'hypothesis', downgradedFrom: c.kind };
}

/** Sau validate: có evidence hợp lệ thì verified_fact / independent_research tối đa là opinion. */
export function postAgentEconomy(topic, c) {
  if ((c.evidence ?? []).length === 0 || !(c.kind === 'verified_fact' || c.kind === 'independent_research') || !applies(topic, c)) return c;
  return { ...c, kind: 'opinion', downgradedFrom: c.kind };
}
