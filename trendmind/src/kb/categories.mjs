// 6 mảng nghiên cứu của TRENDMIND, kèm nhãn và mô tả tiếng Việt.
import { CATEGORIES } from '../storage/schemas.mjs';

export { CATEGORIES };

export const CATEGORY_INFO = {
  'ai-ecosystem': { label: 'Hệ sinh thái AI', description: 'Mô hình, nền tảng, hạ tầng và các bên chơi chính trong hệ sinh thái AI.' },
  'ai-seo-geo': { label: 'AI SEO / GEO', description: 'Tối ưu hiển thị trên công cụ tìm kiếm và công cụ trả lời AI (SEO, GEO, AEO).' },
  'ai-agents': { label: 'AI Agents', description: 'Tác tử AI tự chủ: kiến trúc, công cụ, giao thức và ứng dụng thực tế.' },
  'ai-wallet': { label: 'AI Wallet', description: 'Ví và thanh toán cho AI/agent: danh tính, uỷ quyền chi tiêu, stablecoin.' },
  'agent-economy': { label: 'Kinh tế agent', description: 'Thị trường và mô hình kinh doanh nơi các agent giao dịch và phối hợp với nhau.' },
  'ai-business': { label: 'AI trong kinh doanh', description: 'Cơ hội, mô hình doanh thu và triển khai AI cho doanh nghiệp, gồm thị trường Việt Nam.' },
};
