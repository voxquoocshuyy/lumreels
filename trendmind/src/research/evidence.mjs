// Validator bằng chứng: quyết định bằng code, không tin LLM.
// Quy tắc: claim kind cần evidence (EVIDENCE_REQUIRED_KINDS) phải có >=1 evidence; mọi evidence (kể cả của inference/
// hypothesis/prediction) phải trỏ tới document có thật và `quote` phải là chuỗi con của văn bản đã lưu của document.
//
// LƯU Ý TRUNG THỰC: quote có mặt trong tài liệu KHÔNG có nghĩa là quote ủng hộ (support) cho claim; validator chỉ chứng minh
// trích dẫn là có thật và document tồn tại, không chứng minh suy luận từ quote tới claim là đúng. Cần người rà soát.
//
// GIỚI HẠN: repo chỉ lưu `excerpt` (<=500 ký tự) làm nội dung truy xuất được, nên "văn bản đã lưu" ở đây là
// `title + '\n' + excerpt`. Quote chỉ kiểm được trong phạm vi đó. (Tương lai: lưu nội dung đầy đủ hơn để kiểm sâu hơn.)
import { z } from 'zod';
import { CLAIM_KINDS, EVIDENCE_REQUIRED_KINDS, EvidenceSchema } from '../storage/schemas.mjs';

export const MIN_QUOTE = 12;
export const MAX_QUOTE = 400;

export const RawClaimSchema = z.object({
  text: z.string().trim().min(1).max(1500),
  kind: z.enum(CLAIM_KINDS),
  confidence: z.enum(['low', 'medium', 'high']),
  evidence: z.array(EvidenceSchema).max(10).default([]),
  conflictGroup: z.string().trim().min(1).max(80).optional(),
  horizon: z.enum(['short', 'medium', 'long']).optional(), // chỉ forecast dùng
  downgradedFrom: z.enum(CLAIM_KINDS).optional(), // do code ghi khi hạ cấp (b2a.mjs), không nhận từ model
});

// Chuẩn hoá để so sánh: NFC, gộp khoảng trắng, không phân biệt hoa/thường.
export const normalize = (s) => String(s ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
export const documentText = (doc) => `${doc.title ?? ''}\n${doc.excerpt ?? ''}`;

/** Kiểm một evidence. Trả null nếu hợp lệ, hoặc mã lý do. */
export function checkEvidence(e, repos) {
  const doc = repos.documents.get(e.documentId);
  if (!doc) return 'unknown_document';
  const q = normalize(e.quote);
  if (q.length < MIN_QUOTE || q.length > MAX_QUOTE) return 'quote_not_in_document';
  return normalize(documentText(doc)).includes(q) ? null : 'quote_not_in_document';
}

/**
 * validateClaims(rawClaims, repos) -> { accepted, rejected: [{claim, reason}] }
 * reason: 'invalid_shape' | 'no_evidence' | 'unknown_document' | 'quote_not_in_document'.
 * `accepted` là claim thô đã parse (chưa có id/topicId/createdAt: workflow gán rồi mới lưu bằng repos.claims.add).
 */
export function validateClaims(rawClaims, repos) {
  const accepted = []; const rejected = [];
  for (const claim of Array.isArray(rawClaims) ? rawClaims : []) {
    const p = RawClaimSchema.safeParse(claim);
    if (!p.success) { rejected.push({ claim, reason: 'invalid_shape' }); continue; }
    const c = p.data;
    if (EVIDENCE_REQUIRED_KINDS.includes(c.kind) && c.evidence.length < 1) { rejected.push({ claim, reason: 'no_evidence' }); continue; }
    let bad = null;
    for (const e of c.evidence) { bad = checkEvidence(e, repos); if (bad) break; }
    if (bad) rejected.push({ claim, reason: bad }); else accepted.push(c);
  }
  return { accepted, rejected };
}
