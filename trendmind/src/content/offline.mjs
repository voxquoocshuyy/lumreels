// Handler offline cho 'content:ideas' và 'content:script': quy tắc + template tiếng Việt trung tính, KHÔNG dùng LLM.
// Trung thực về giới hạn: chỉ trình bày lại claim đã lưu (kèm nhãn loại), không phân tích sâu, không thêm số liệu.
import { registerOffline } from '../llm/offline.mjs';

// Lấy khối UNTRUSTED <label> (JSON) trong prompt do generate.mjs dựng.
export function blockFromPrompt(prompt, label) {
  const m = new RegExp(`<<<UNTRUSTED ${label}>>>\\n([\\s\\S]*?)\\n<<<END UNTRUSTED ${label}>>>`).exec(String(prompt));
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch { return null; }
}

// Số trong tiêu đề chủ đề không có trong claim thì bỏ (tránh đưa số không có nguồn vào kịch bản).
const scrubNumbers = (text, blob) => String(text ?? '').replace(/(?<![\p{L}\p{N}_])\d[\d.,]*%?(?![\p{L}\p{N}_])/gu, (m) => (blob.includes(m) ? m : '')).replace(/\s{2,}/g, ' ').trim();
const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const endSentence = (s) => { const t = oneLine(s); return /[.!?]$/.test(t) ? t : `${t}.`; };

const ANGLES = [
  { audience: 'Người mới tìm hiểu AI', problem: 'Khó theo kịp tin AI mỗi tuần và không biết đâu là dữ kiện', title: (t) => `${t}: điều cần biết trong 60 giây`, angle: 'Tóm tắt nhanh các dữ kiện chính từ nguồn đã thu thập' },
  { audience: 'Người làm nội dung và marketing', problem: 'Khó phân biệt thông tin đã kiểm chứng với suy đoán', title: (t) => `Đâu là dữ kiện, đâu là giả thuyết về ${t}?`, angle: 'Phân loại từng phát biểu theo mức độ bằng chứng' },
  { audience: 'Chủ doanh nghiệp nhỏ', problem: 'Không rõ chủ đề này liên quan gì tới công việc kinh doanh hằng ngày', title: (t) => `${t}: nó liên quan gì tới doanh nghiệp nhỏ?`, angle: 'Gắn dữ kiện với câu hỏi thực tế của doanh nghiệp nhỏ' },
  { audience: 'Lập trình viên và người làm sản phẩm', problem: 'Cần biết điểm kỹ thuật nào đáng thử trước khi đầu tư thời gian', title: (t) => `${t}: điểm kỹ thuật đáng thử đầu tiên`, angle: 'Nhìn từ góc độ xây dựng và thử nghiệm nhỏ' },
  { audience: 'Người cần ra quyết định thận trọng', problem: 'Sợ bị cuốn theo xu hướng mà bỏ qua rủi ro và giới hạn', title: (t) => `${t}: rủi ro và giới hạn cần nhớ`, angle: 'Nêu rõ giới hạn của bằng chứng và những điều chưa biết' },
];

registerOffline('content:ideas', ({ prompt }) => {
  const topic = blockFromPrompt(prompt, 'topic') ?? {};
  const claims = (blockFromPrompt(prompt, 'claims') ?? []).filter((c) => c?.claimId);
  const blob = claims.map((c) => c.text).join(' ');
  const t = scrubNumbers(topic.title, blob) || 'Chủ đề này';
  const n = Math.min(5, Math.max(3, claims.length));
  return {
    ideas: ANGLES.slice(0, n).map((a, i) => ({
      audience: a.audience, problem: a.problem, title: a.title(t), angle: a.angle,
      claimIds: claims.length ? [...new Set([claims[i % claims.length].claimId, claims[(i + 1) % claims.length].claimId])] : [],
    })),
  };
});

const HASHTAGS = {
  'ai-ecosystem': ['#AI', '#LLM', '#AIecosystem'], 'ai-seo-geo': ['#GEO', '#SEO', '#AIsearch'], 'ai-agents': ['#AIagent', '#agenticAI', '#BuildWithAI'],
  'ai-wallet': ['#AIwallet', '#agenticpayments', '#stablecoin'], 'agent-economy': ['#agenteconomy', '#AIagent', '#agenticpayments'], 'ai-business': ['#AIbusiness', '#AIadoption', '#GenAI'],
};
const KIND_PREFIX = {
  verified_fact: 'Theo nguồn đã thu thập: ', company_announcement: 'Theo công bố của công ty: ', independent_research: 'Theo nghiên cứu độc lập: ',
  opinion: 'Một quan điểm trong nguồn: ', inference: 'Giả thuyết (suy luận, chưa kiểm chứng): ', hypothesis: 'Giả thuyết (chưa kiểm chứng): ', prediction: 'Dự báo (có thể không xảy ra): ',
};
const claimLine = (c) => endSentence(`${KIND_PREFIX[c.kind] ?? 'Theo nguồn: '}${oneLine(c.text)}`);

registerOffline('content:script', ({ prompt }) => {
  const topic = blockFromPrompt(prompt, 'topic') ?? {};
  const idea = blockFromPrompt(prompt, 'idea') ?? {};
  const claims = (blockFromPrompt(prompt, 'claims') ?? []).filter((c) => c?.claimId);
  const blob = claims.map((c) => c.text).join(' ');
  const t = scrubNumbers(topic.title, blob) || 'chủ đề này';
  const agent = topic.category === 'agent-economy';
  const lines = claims.map(claimLine);
  const hook = `Bạn đã nghe về ${t.split(' ').slice(0, 8).join(' ')} chưa?`;
  const intro = endSentence(`Chủ đề hôm nay: ${t}`);
  const angle = endSentence(`Góc nhìn: ${scrubNumbers(idea.angle, blob) || 'tóm tắt từ nguồn đã thu thập'}`);
  const caveat = 'Đây là tóm tắt từ nguồn đã thu thập, bạn nên tự kiểm chứng nguồn trước khi dùng.';
  const hypo = agent ? 'Kinh tế agent mới là giả thuyết: có thể hình thành, nhưng chưa phải thị trường đã được chứng minh.' : 'Phần nào là suy luận hay giả thuyết đều được ghi rõ nhãn.';
  const cta = 'Theo dõi để xem phần tiếp theo.';
  const join = (...xs) => xs.filter(Boolean).join(' ');
  const s30 = join(hook, intro, lines[0], caveat, cta);
  const s45 = join(hook, intro, lines[0], lines[1], angle, caveat, cta);
  const s60 = join(hook, intro, lines[0], lines[1], lines[2], angle, hypo, caveat, cta);
  const title = oneLine(scrubNumbers(idea.title, blob)) || t;
  return {
    hook3s: hook, script30: s30, script45: s45, script60: s60, voiceover: s60,
    caption: `${title}. Tóm tắt từ nguồn đã thu thập, xem phần trích dẫn để kiểm chứng.`,
    cta,
    hashtags: HASHTAGS[topic.category] ?? ['#AI', '#AIagent'],
    visuals: ['Tiêu đề lớn trên nền tối', 'Hiện từng câu trích dẫn kèm nhãn loại (dữ kiện / giả thuyết / dự báo)', 'Màn hình kết: nhắc kiểm chứng nguồn'],
    platformVariants: {
      youtubeShorts: { caption: `${title} #Shorts` },
      facebookReels: { caption: `${title}. Bạn nghĩ sao về chủ đề này?` },
      instagramReels: { caption: `${title}. Lưu lại để xem sau.` },
    },
    citations: claims.map((c) => c.claimId),
  };
});
