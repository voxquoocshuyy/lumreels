// Handler offline cho workflow: chạy pipeline không cần LLM, trung thực về giới hạn.
//  - research:discover: phân loại theo từ khoá (classifyByKeywords) các tài liệu chưa có chủ đề.
//  - các workflow claim còn lại: "tóm tắt trích xuất" kind inference, confidence low, trích đúng câu đầu của excerpt.
//  - forecast: KHÔNG hỗ trợ offline (không thể dự báo mà không bịa) -> NotSupportedOffline.
import { registerOffline, classifyByKeywords } from '../llm/offline.mjs';
import { CATEGORY_INFO } from '../kb/categories.mjs';

// Lấy danh sách tài liệu từ khối UNTRUSTED documents trong prompt (JSON do workflow dựng).
function docsFromPrompt(prompt) {
  const m = /<<<UNTRUSTED documents>>>\n([\s\S]*?)\n<<<END UNTRUSTED documents>>>/.exec(String(prompt));
  if (!m) return [];
  try { const a = JSON.parse(m[1]); return Array.isArray(a) ? a : []; } catch { return []; }
}

export const firstSentence = (s) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  const m = /^(.+?[.!?。])(?:\s|$)/.exec(t);
  return (m ? m[1] : t).slice(0, 300);
};

registerOffline('research:discover', ({ prompt }) => {
  const byCat = new Map();
  for (const d of docsFromPrompt(prompt)) {
    const { category } = classifyByKeywords(`${d.title ?? ''}\n${d.excerpt ?? ''}`);
    if (!category) continue;
    if (!byCat.has(category)) byCat.set(category, []);
    byCat.get(category).push(d.documentId);
  }
  return {
    topics: [...byCat].map(([category, documentIds]) => ({
      category, slug: `de-xuat-${category}`, title: `Đề xuất (từ khoá): ${CATEGORY_INFO[category].label}`, documentIds,
    })),
  };
});

const extractive = ({ prompt }) => ({
  claims: docsFromPrompt(prompt).slice(0, 8).flatMap((d) => {
    const quote = firstSentence(d.excerpt);
    if (quote.length < 12) return []; // quá ngắn để làm bằng chứng
    return [{
      text: `Tóm tắt trích xuất: ${quote}`, kind: 'inference', confidence: 'low',
      evidence: [{ documentId: d.documentId, quote }],
    }];
  }),
});
for (const w of ['deep', 'verify', 'compare', 'technology', 'landscape', 'business', 'vietnam']) registerOffline(`research:${w}`, extractive);
