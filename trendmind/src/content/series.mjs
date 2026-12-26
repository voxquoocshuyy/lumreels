// 4 series nội dung. `categories`: các category chủ đề được ưu tiên cho series (thứ tự = ưu tiên).
// Mỗi category thuộc đúng MỘT series (seriesForCategory) để ý tưởng sinh từ chủ đề luôn có series.
export const SERIES = Object.freeze([
  { id: 'ai-radar', name: 'AI Radar', description: 'Điểm tin và xu hướng AI đáng chú ý, dựa trên nguồn đã thu thập.', categories: ['ai-ecosystem', 'ai-seo-geo'] },
  { id: 'ai-business-shift', name: 'AI Business Shift', description: 'AI đổi cách làm kinh doanh: dữ kiện, cơ hội, rủi ro.', categories: ['ai-business'] },
  { id: 'agent-economy', name: 'Agent Economy', description: 'Kinh tế agent, thanh toán do agent thực hiện: luôn trình bày là giả thuyết.', categories: ['agent-economy', 'ai-wallet'] },
  { id: 'build-with-ai', name: 'Build With AI', description: 'Xây sản phẩm và quy trình với AI agent, công cụ, giao thức.', categories: ['ai-agents'] },
]);

export const seriesById = (id) => SERIES.find((s) => s.id === id) ?? null;

/** Series của một category chủ đề; category lạ -> AI Radar (series tổng hợp). */
export const seriesForCategory = (category) => SERIES.find((s) => s.categories.includes(category)) ?? SERIES[0];
