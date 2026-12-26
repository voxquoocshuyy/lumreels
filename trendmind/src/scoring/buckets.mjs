// Phân nhóm xu hướng từ 6 thành phần + ngưỡng trong config.scoring.buckets. Quy tắc (thứ tự ưu tiên, xác định):
//   1. trending_now : momentum >= trendingNow.momentumMin
//   2. long_term    : growth >= longTerm.growthMin VÀ business >= longTerm.businessMin VÀ momentum <= longTerm.momentumMax
//   3. emerging     : momentum >= emerging.momentumMin VÀ growth >= emerging.growthMin
//   4. unclassified : còn lại
// long_term đứng trước emerging vì cần cả growth lẫn business cao (điều kiện chặt hơn); vùng momentum chồng lấn
// (emerging.momentumMin..longTerm.momentumMax) mà business cao thì là long_term, ngược lại là emerging.
// Ngưỡng so sánh bằng >= / <= (biên thuộc về nhóm). Chưa xét "tuổi chủ đề" (spec nhắc) vì chưa có dữ liệu tuổi đáng tin.
export const BUCKET_LABELS = { trending_now: 'Trending Now', emerging: 'Emerging', long_term: 'Long-term', unclassified: 'Chưa phân loại' };

export function bucketOf(c, t) {
  const { momentum, growth, business } = c;
  if (momentum >= t.trendingNow.momentumMin) return 'trending_now';
  if (growth >= t.longTerm.growthMin && business >= t.longTerm.businessMin && momentum <= t.longTerm.momentumMax) return 'long_term';
  if (momentum >= t.emerging.momentumMin && growth >= t.emerging.growthMin) return 'emerging';
  return 'unclassified';
}
