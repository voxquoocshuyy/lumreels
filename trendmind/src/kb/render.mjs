// Render tài liệu nghiên cứu 17 mục thành Markdown bằng template tĩnh (không gọi LLM).
import { z } from 'zod';
import { ClaimSchema, DocumentSchema, CATEGORIES, EVIDENCE_REQUIRED_KINDS } from '../storage/schemas.mjs';

export const SECTIONS = [
  'Research question', 'Executive summary', 'Background and context', 'Verified developments',
  'Technologies and protocols', 'Key companies and market players', 'Real-world use cases',
  'Business opportunities', 'Technical opportunities', 'Risks and limitations', 'Vietnam market relevance',
  'Short-term outlook (1-3 months)', 'Medium-term outlook (6-12 months)', 'Long-term outlook (1-3 years)',
  'Sources and citations', 'Unresolved questions', 'Last updated',
];

export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const EMPTY = '_Chưa có dữ liệu_';
// Các mục do render sinh ra, không nhận từ `sections`.
const GENERATED = ['Research question', 'Sources and citations', 'Last updated'];

export const KIND_LABELS = {
  verified_fact: 'VERIFIED FACT / Sự thật đã kiểm chứng',
  company_announcement: 'COMPANY ANNOUNCEMENT / Công bố của công ty',
  independent_research: 'INDEPENDENT RESEARCH / Nghiên cứu độc lập',
  opinion: 'OPINION / Ý kiến',
  prediction: 'PREDICTION / Dự đoán',
  inference: 'INFERENCE / Suy luận',
  hypothesis: 'HYPOTHESIS / Giả thuyết',
};

/**
 * @typedef {Object} ResearchDoc
 * @property {string} topicId
 * @property {string} category        một trong CATEGORIES
 * @property {string} slug            /^[a-z0-9]+(?:-[a-z0-9]+)*$/
 * @property {string} title
 * @property {string} researchQuestion
 * @property {Record<string, string[]>} sections  tiêu đề mục -> các đoạn văn (mục tự sinh không nhận ở đây)
 * @property {object[]} claims        Claim (hiện ở "Verified developments")
 * @property {object[]} documents     Document dùng để dẫn nguồn
 * @property {string} lastUpdated     ISO
 */
export const ResearchDocSchema = z.object({
  topicId: z.string().min(1),
  category: z.enum(CATEGORIES),
  slug: z.string().regex(SLUG_RE),
  title: z.string().min(1),
  researchQuestion: z.string(),
  sections: z.record(z.string(), z.array(z.string())).default({}),
  claims: z.array(ClaimSchema).default([]),
  documents: z.array(DocumentSchema).default([]),
  lastUpdated: z.string().min(1),
}).superRefine((d, ctx) => {
  for (const k of Object.keys(d.sections)) {
    if (!SECTIONS.includes(k) || GENERATED.includes(k)) {
      ctx.addIssue({ code: 'custom', path: ['sections', k], message: `tiêu đề mục không hợp lệ: "${k}"` });
    }
  }
});

// Văn bản do LLM sinh có thể chứa dòng markdown cấu trúc. Vô hiệu hoá bằng cách thêm "\\" đầu dòng:
// heading ATX, hàng rào code, thẻ HTML, gạch dưới setext / đường kẻ ngang.
const LINE_BREAK = /\r\n|[\r\n\u2028\u2029\u0085]/;
const STRUCTURAL_LINE = /^\s*(?:#{1,6}(?:\s|$)|`{3,}|~{3,}|<|(?:=+|-+|\*{3,}|_{3,})\s*$)/;
export function neutralise(text) {
  return String(text ?? '').split(LINE_BREAK).map((ln) => (STRUCTURAL_LINE.test(ln) ? `\\${ln.trimStart()}` : ln)).join('\n');
}
export const oneLine = (s) => String(s ?? '').replace(/[\s\u0085]+/g, ' ').trim();
const paras = (arr) => (arr ?? []).map((s) => neutralise(String(s).trim())).filter(Boolean);
const block = (lines) => (lines.length ? lines.join('\n\n') : EMPTY);
// Mục (không phải mục tự sinh) mà một claim được phép chỉ định qua trường `section`; mặc định "Verified developments".
const CLAIM_SECTIONS = SECTIONS.filter((s) => !GENERATED.includes(s));

// Trả { markdown, citedDocumentIds, claimIds }.
export function renderResearchDocFull(input) {
  const doc = ResearchDocSchema.parse(input);
  const byId = new Map(doc.documents.map((d) => [d.id, d]));
  const order = []; // documentId theo thứ tự dùng lần đầu
  const num = (id) => {
    const doc1 = byId.get(id);
    if (!doc1) throw new Error(`renderResearchDoc: evidence trỏ tới document không có: ${id}`);
    let i = order.indexOf(id);
    if (i < 0) { order.push(id); i = order.length - 1; }
    return i + 1;
  };

  const claimLinesBySection = new Map();
  for (const c of doc.claims) {
    const label = `[${KIND_LABELS[c.kind]}]`;
    const text = oneLine(c.text); // một dòng: không thể mở heading/khối mới
    const line = EVIDENCE_REQUIRED_KINDS.includes(c.kind)
      ? `- ${label} ${text} ${[...new Set(c.evidence.map((e) => num(e.documentId)))].sort((a, b) => a - b).map((n) => `[${n}]`).join(' ')} (độ tin cậy: ${c.confidence})`
      : `- ${label} ${text} (độ tin cậy: ${c.confidence})`;
    const sec = CLAIM_SECTIONS.includes(c.section) ? c.section : 'Verified developments';
    if (!claimLinesBySection.has(sec)) claimLinesBySection.set(sec, []);
    claimLinesBySection.get(sec).push(line);
  }

  // Khối nguồn dựng riêng (order đã đầy đủ sau khi duyệt claim), ghép trực tiếp, không qua placeholder văn bản.
  const sources = order.length
    ? order.map((id, i) => {
      const d = byId.get(id);
      return `[${i + 1}] ${oneLine(d.title)} — ${oneLine(d.url)}\n    - Nhà xuất bản: ${oneLine(d.publisher) || 'không rõ'}\n    - Ngày đăng: ${d.publishedAt ?? 'không rõ'}\n    - Ngày thu thập: ${d.retrievedAt}`;
    }).join('\n')
    : EMPTY;

  const title = oneLine(doc.title);
  const out = [`# ${title}`];
  for (const sec of SECTIONS) {
    let body;
    if (sec === 'Research question') body = neutralise(doc.researchQuestion.trim()) || EMPTY;
    else if (sec === 'Last updated') body = oneLine(doc.lastUpdated);
    else if (sec === 'Sources and citations') body = sources;
    else body = block([...paras(doc.sections[sec]), ...(claimLinesBySection.has(sec) ? [claimLinesBySection.get(sec).join('\n')] : [])]);
    out.push(`## ${sec}\n\n${body}`);
  }
  const markdown = `${out.join('\n\n')}\n`;

  // Chốt chặn: danh sách heading phải đúng bằng tiêu đề + SECTIONS.
  const got = [...markdown.matchAll(/^#{1,6}(?:\s.*|)$/gm)].map((m) => m[0]);
  // Cũng cấm dạng heading khác trong thân: setext (=== / --- dưới dòng chữ), thẻ HTML <h1-6>, và ký tự xuống dòng lạ.
  if (/[\r\u2028\u2029\u0085]/.test(markdown) || /^ {0,3}(?:=+|-+)\s*$/m.test(markdown) || /^\s*<h[1-6][\s>]/im.test(markdown)) throw new Error('renderResearchDoc: heading bị thay đổi (setext/HTML/xuống dòng lạ)');
  const want = [`# ${title}`, ...SECTIONS.map((s) => `## ${s}`)];
  if (got.length !== want.length || got.some((g, i) => g !== want[i])) throw new Error('renderResearchDoc: heading bị thay đổi (nghi ngờ tiêm markdown)');
  return { markdown, citedDocumentIds: order, claimIds: doc.claims.map((c) => c.id), doc };
}

export function renderResearchDoc(doc) {
  return renderResearchDocFull(doc).markdown;
}
