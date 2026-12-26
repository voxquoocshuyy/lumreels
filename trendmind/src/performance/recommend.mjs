// Khuyến nghị CHỈ mang tính tham khảo (advisory): không tự đổi trọng số chấm điểm, không khẳng định nhân quả, không bao giờ 'strong'.
// Văn bản dùng điều kiện ("có thể"), nêu số bài (basedOnN) và chỉ nhắc số có trong báo cáo. Mọi văn bản qua hasOverclaim.
import { hasOverclaim } from '../scoring/components.mjs';

export const ADVISORY_NOTE = 'Khuyến nghị chỉ để tham khảo; hệ thống không tự đổi trọng số chấm điểm hay quy tắc nội dung.';
const CAVEAT = 'Chỉ là quan sát tương quan trên dữ liệu đã nhập tay/CSV, không cho biết nguyên nhân; hãy kiểm tra thêm trước khi thay đổi cách làm.';
const PLATFORM_LABEL = { youtube_shorts: 'YouTube Shorts', facebook_reels: 'Facebook Reels', instagram_reels: 'Instagram Reels' };

// Nhãn lấy từ dữ liệu người dùng: nếu chứa từ khẳng định tuyệt đối thì dùng cách gọi trung tính.
const safeLabel = (label, fallback) => (label && !hasOverclaim(label) && String(label).length <= 120 ? `"${label}"` : fallback);

export function recommend(report) {
  if (!report || report.sampleSize === 0) return [];
  const N = report.sampleSize;
  if (report.warnings.includes('insufficient_data')) {
    return [{ id: 'insufficient_data', text: `Dữ liệu mới có ${N} bài, chưa đủ để rút ra khuyến nghị đáng tin; có thể cần nhập thêm chỉ số của các bài đã đăng.`, basedOnN: N, strength: 'weak', caveat: CAVEAT }];
  }
  const strengthOf = (n) => (n >= report.minSample ? 'moderate' : 'weak');
  const out = [];
  const top = report.topTopics.find((t) => t.score !== null);
  if (top) out.push({ id: 'topic', text: `Trong dữ liệu mới có ${N} bài, chủ đề ${safeLabel(top.label, 'đứng đầu')} có thể đáng thử lặp lại (dựa trên ${top.basedOnN} bài có số liệu giữ chân người xem).`, basedOnN: top.basedOnN, strength: strengthOf(top.basedOnN), caveat: CAVEAT });
  const angle = report.topAngles.find((t) => t.score !== null);
  if (angle) out.push({ id: 'angle', text: `Góc nội dung ${safeLabel(angle.label, 'đứng đầu')} có thể phù hợp để thử thêm (dựa trên ${angle.basedOnN} bài).`, basedOnN: angle.basedOnN, strength: strengthOf(angle.basedOnN), caveat: CAVEAT });
  if (report.bestDuration !== null) {
    const g = report.durationGroups.find((x) => x.durationS === report.bestDuration);
    out.push({ id: 'duration', text: `Video ${report.bestDuration} giây có thể có tỷ lệ xem hết cao hơn các độ dài khác trong dữ liệu hiện có (dựa trên ${g.basedOnN} bài ở nhóm này).`, basedOnN: g.basedOnN, strength: 'weak', caveat: CAVEAT });
  }
  const pf = report.platformDiff.filter((p) => p.meanCompletionRate !== null);
  if (pf.length >= 2) {
    const best = [...pf].sort((a, b) => b.meanCompletionRate - a.meanCompletionRate)[0];
    out.push({ id: 'platform', text: `${PLATFORM_LABEL[best.platform]} có thể đang có tỷ lệ xem hết cao hơn các nền tảng còn lại (dựa trên ${best.n} bài ở nền tảng này).`, basedOnN: best.n, strength: 'weak', caveat: CAVEAT });
  }
  return out.filter((r) => !hasOverclaim(r.text));
}
