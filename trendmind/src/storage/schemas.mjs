// Schema zod cho mọi bản ghi TRENDMIND. Mọi bản ghi có schemaVersion: 1.
// demo:true = nội dung giữ chỗ; sample:true = báo cáo/kịch bản MẪU dựng từ nguồn thật, đã kiểm nguồn thủ công nhưng CHƯA được người duyệt.
import { z } from 'zod';

export const CATEGORIES = ['ai-ecosystem', 'ai-seo-geo', 'ai-agents', 'ai-wallet', 'agent-economy', 'ai-business'];
export const CLAIM_KINDS = ['verified_fact', 'company_announcement', 'independent_research', 'opinion', 'prediction', 'inference', 'hypothesis'];
export const EVIDENCE_REQUIRED_KINDS = ['verified_fact', 'company_announcement', 'independent_research', 'opinion'];
export const COMPONENTS = ['momentum', 'growth', 'business', 'viral', 'differentiation', 'credibility'];
export const PLATFORMS = ['youtube_shorts', 'facebook_reels', 'instagram_reels'];
export const SCRIPT_STATUSES = ['draft', 'pending_approval', 'approved', 'exported'];
// Máy trạng thái script: nguồn duy nhất cho cả repo (CAS) lẫn content/approval.
export const SCRIPT_TRANSITIONS = Object.freeze({
  draft: ['pending_approval'], pending_approval: ['approved', 'draft'], approved: ['exported'], exported: [],
});
export const TOPIC_STATUSES = ['new', 'proposed', 'approved', 'archived'];
export const IDEA_STATUSES = ['new', 'scripted', 'dropped'];
export const BUCKETS = ['trending_now', 'emerging', 'long_term', 'unclassified'];

const sv = z.literal(1).default(1);
const id = z.string().min(1);
const iso = z.string().min(1);
const num0100 = z.number().min(0).max(100);
// looseObject: giữ trường lạ để các task sau mở rộng schema mà không mất dữ liệu.
const loose = (shape) => z.looseObject({ schemaVersion: sv, ...shape });

export const SourceSchema = loose({
  id, type: z.string().min(1), name: z.string().min(1), url: z.string().min(1),
  tier: z.number().int().min(1).max(3), enabled: z.boolean(), verified: z.boolean(),
  notes: z.string().optional(), lastOkAt: iso.nullable().optional(), lastError: z.string().nullable().optional(),
  failCount: z.number().int().min(0).default(0), demo: z.boolean().optional(),
});

export const DocumentSchema = loose({
  id, sourceId: id, url: z.string().min(1), canonicalUrl: z.string().min(1), title: z.string(),
  publisher: z.string().optional(), author: z.string().optional(),
  publishedAt: iso.nullable(), updatedAt: iso.nullable(), retrievedAt: iso,
  contentHash: z.string().min(1), excerpt: z.string().optional(),
  metrics: z.record(z.string(), z.number()).optional(),
  topicIds: z.array(id), demo: z.boolean().optional(), sample: z.boolean().optional(),
});

export const TopicSchema = loose({
  id, category: z.enum(CATEGORIES), slug: z.string().min(1), title: z.string().min(1),
  status: z.enum(TOPIC_STATUSES), approvedBy: z.string().optional(), approvedByType: z.literal('human').optional(), approvedAt: iso.optional(),
  demo: z.boolean().optional(), sample: z.boolean().optional(),
});

export const EvidenceSchema = z.object({
  documentId: id, quote: z.string().min(1), locator: z.string().optional(),
});

export const ClaimSchema = loose({
  id, topicId: id, text: z.string().min(1), kind: z.enum(CLAIM_KINDS),
  confidence: z.enum(['low', 'medium', 'high']),
  evidence: z.array(EvidenceSchema).default([]),
  conflictGroup: z.string().optional(), createdAt: iso, demo: z.boolean().optional(), sample: z.boolean().optional(),
}).superRefine((c, ctx) => {
  if (EVIDENCE_REQUIRED_KINDS.includes(c.kind) && c.evidence.length < 1) {
    ctx.addIssue({ code: 'custom', path: ['evidence'], message: `claim kind "${c.kind}" cần ít nhất 1 evidence` });
  }
});

export const ComponentsSchema = z.object(Object.fromEntries(COMPONENTS.map((k) => [k, num0100])));

export const ScoreSchema = loose({
  id, topicId: id, computedAt: iso, configVersion: z.string().min(1), components: ComponentsSchema,
  total: num0100, bucket: z.enum(BUCKETS), confidence: z.enum(['low', 'medium', 'high']),
  rationale: z.string(), evidenceIds: z.array(id).optional(),
});

export const AdjustmentSchema = loose({
  topicId: id, component: z.enum(COMPONENTS), value: num0100, reason: z.string().min(1),
  actor: z.string().min(1), at: iso,
});

export const IdeaSchema = loose({
  id, topicId: id, series: z.string().min(1), audience: z.string().min(1), problem: z.string().min(1),
  title: z.string().min(1), angle: z.string().min(1), claimIds: z.array(id).min(1),
  status: z.enum(IDEA_STATUSES), createdAt: iso, demo: z.boolean().optional(), sample: z.boolean().optional(),
  generatedBy: z.string().optional(), droppedIdeas: z.number().int().min(0).optional(),
});

// approved/exported chỉ hợp lệ khi có người duyệt thật: approvedBy khác rỗng, approvedByType === 'human', approvedAt.
// (Kiểm ở mức schema: mọi đường ghi đều qua zod nên không thể ghi 'approved' không có người duyệt.)
export const ScriptSchema = loose({
  id, ideaId: id.optional(), topicId: id, series: z.string().optional(), angle: z.string().optional(),
  title: z.string().optional(), hook3s: z.string().optional(),
  script30: z.string().optional(), script45: z.string().optional(), script60: z.string().optional(),
  voiceover: z.string().optional(), caption: z.string().optional(), cta: z.string().optional(),
  hashtags: z.array(z.string()).default([]), visuals: z.any().optional(),
  platformVariants: z.record(z.string(), z.any()).optional(),
  citations: z.array(id).default([]), status: z.enum(SCRIPT_STATUSES),
  issues: z.array(z.any()).optional(), jobId: z.string().optional(), parentId: id.optional(),
  approvedBy: z.string().optional(), approvedByType: z.literal('human').optional(), approvedAt: iso.optional(),
  createdAt: iso.optional(), updatedAt: iso.optional(), demo: z.boolean().optional(), sample: z.boolean().optional(),
  generatedBy: z.string().optional(), citationsAutofilled: z.boolean().optional(),
}).superRefine((sc, ctx) => {
  if (sc.status !== 'approved' && sc.status !== 'exported') return;
  if (!sc.approvedBy || !sc.approvedBy.trim()) ctx.addIssue({ code: 'custom', path: ['approvedBy'], message: `status "${sc.status}" cần approvedBy (tên người duyệt)` });
  if (sc.approvedByType !== 'human') ctx.addIssue({ code: 'custom', path: ['approvedByType'], message: `status "${sc.status}" chỉ do người (approvedByType "human") đặt được` });
  if (!sc.approvedAt) ctx.addIssue({ code: 'custom', path: ['approvedAt'], message: `status "${sc.status}" cần approvedAt` });
});

// Nhật ký chuyển trạng thái script (chỉ thêm). from = null khi tạo bản sửa từ script đã duyệt.
export const ScriptAuditSchema = loose({
  scriptId: id, from: z.enum(SCRIPT_STATUSES).nullable(), to: z.enum(SCRIPT_STATUSES), at: iso,
  actor: z.object({ type: z.enum(['human', 'system', 'llm']), name: z.string().min(1) }),
  reason: z.string().optional(), issuesSnapshot: z.array(z.any()).default([]),
});

export const PublicationSchema = loose({
  id, scriptId: id, platform: z.enum(PLATFORMS), url: z.string().optional(),
  publishedAt: iso.nullable().optional(), durationS: z.union([z.literal(30), z.literal(45), z.literal(60)]).optional(),
  notes: z.string().optional(), demo: z.boolean().optional(),
});

const metricNum = z.number().nullable();
export const MetricSchema = loose({
  publicationId: id, platform: z.enum(PLATFORMS), capturedAt: iso,
  views: metricNum, reach: metricNum, avgWatchTimeS: metricNum, retention: metricNum, completionRate: metricNum,
  likes: metricNum, comments: metricNum, shares: metricNum, saves: metricNum, followersGained: metricNum,
  source: z.enum(['manual', 'csv']),
});

// Snapshot chỉ số của TÀI LIỆU (sao GitHub, điểm HN...) tại thời điểm chấm điểm, để lần sau tính tăng trưởng.
// Tách khỏi MetricSchema (chỉ số hiệu suất video theo publication).
export const DocMetricSnapshotSchema = loose({
  documentId: id, topicId: id, capturedAt: iso, metrics: z.record(z.string(), z.number()),
});

export const JobRunSchema = loose({
  id, job: z.string().min(1), startedAt: iso, finishedAt: iso.optional(),
  status: z.enum(['ok', 'partial', 'error']), stats: z.record(z.string(), z.any()).default({}),
  error: z.string().optional(),
});
