# TRENDMIND — Giới hạn đã biết và roadmap

[← Về README](../../README.md)

Tài liệu này tách hai phần: **giới hạn đã biết** (hệ thống hiện đang như vậy) và **roadmap** (chưa làm). Nguồn: các lượt review từng task và sổ ghi các lỗi nhỏ còn hoãn.

## Giới hạn đã biết

### Chưa kiểm chứng bằng LLM thật
- **Chưa từng chạy sinh nội dung bằng model thật.** `claude` CLI ở môi trường phát triển báo `Not logged in`; các test dùng provider giả. Chưa biết chất lượng/độ tuân thủ JSON thực tế, chưa biết hành vi `claude-cli` khi `~/.claude/CLAUDE.md` cấp user được nạp (đã giảm bằng cờ cách ly + khối quy tắc, nhưng chưa quan sát thật). Hãy tự thử `npm run tm -- research deep <topicId>` trên thư mục dữ liệu tạm trước khi tin vào kết quả.
- **Chưa có số đo token/chi phí** (xem [cost.md](cost.md)). Token của sinh ý tưởng/kịch bản chưa được ghi vào `runs.jsonl`.
- Script/báo cáo MẪU (`seed --real`) dựng từ trang nguồn thật nhưng **chưa được người duyệt**: cần đọc lại, nhất là các claim `verified_fact` (người duyệt nên đồng ý hoặc hạ cấp). Chưa đọc paper/đặc tả đầy đủ, chỉ đoạn trích. Nhiều trang không có ngày đăng (`publishedAt: null`); `retrievedAt` của bộ mẫu là mtime file tải.

### Bằng chứng và phân tích
- **Quote chỉ được kiểm trong `title + excerpt` (≤ 500 ký tự)** của tài liệu, vì repo không lưu toàn văn. Quote có thật không đồng nghĩa nó ủng hộ claim.
- **Không chống trùng claim giữa các tiến trình** ở bước ghi: kiểm lại dưới khoá chưa đủ chặt khi hai tiến trình cùng sinh claim.
- **B2A / agent economy không có nguồn độc lập** trong bộ mẫu: chỉ phát biểu của nhà cung cấp và đặc tả; claim chủ đề này bị hạ cấp (verified/independent → opinion). Hệ quả: dữ kiện thật trong chủ đề này cũng bị hạ.
- **Provider `offline` chỉ trích xuất**: claim `inference`, độ tin cậy thấp, câu đầu của excerpt; phân loại theo từ khoá (khớp ranh giới từ nhưng vẫn là heuristic); **`forecast` không hỗ trợ offline**.
- Các danh sách từ khoá/mẫu là heuristic: phát hiện "overclaim" (từ kiểu "chắc chắn"), cảnh báo B2A (có thể báo nhầm câu như "no real market yet"), danh sách từ cấm (`bannedWords`), kiểm số trong script (miễn kiểm cho số ≤ 20 và dạng phiên bản; "Tesla 300" có thể lọt), số viết bằng chữ và một số dạng viết tắt/tách chữ có thể lọt hoặc bị báo thừa. Kiểm tự động giúp, không thay người đọc.
- Điểm Momentum/Credibility tính từ dữ liệu; Growth/Business/Viral/Differentiation là đề xuất (luật hoặc LLM) kèm lý do, không phải dự đoán. "Viral potential" chỉ là heuristic cho tới khi có đủ dữ liệu hiệu suất thật.

### Dữ liệu và thu thập
- **Tài liệu chỉ thêm, không làm mới**: sao GitHub, điểm HN của một tài liệu không cập nhật ở lần thu thập sau (trùng URL nên bị bỏ qua). Snapshot `doc-metrics.jsonl` chỉ ghi giá trị lúc chấm điểm, nên **tăng trưởng (growth) thiếu đường làm mới chỉ số**.
- `claude-cli`: nếu quá giới hạn thì cơ chế thử lại tăng `maxTokens` không có tác dụng (CLI không có cờ max-tokens).
- SSRF guard không phân giải DNS (không chặn tên công khai trỏ vào IP nội bộ); không phủ CGNAT/NAT64. robots.txt 401/403 = cấm hết, 404/4xx khác = cho phép; 5xx/lỗi mạng tạm coi là "cho phép" nhưng KHÔNG cache (lần sau thử lại) và hiện cảnh báo trong lần chạy.
- Sáu feed RSS/Atom trong catalog chưa xác minh; các trang tài liệu (`manual-page`) không thu thập được; GitHub không token chạm giới hạn nhanh.
- Chạy chấm điểm không có khoá liên tiến trình (`scoreTopic`); lịch sử điểm chỉ thêm nên hai lần chạy chồng chỉ sinh hai dòng.

### Duyệt, export, hiệu suất
- **Người duyệt (script và chủ đề) tự khai tên** (tool cục bộ một người, không xác thực); chặn tên kiểu máy và ký tự điều khiển chỉ là rào chính tả. Script demo vẫn duyệt được nhưng bị chặn khi export (cần `--allow-demo`).
- Export không có nút "force" trong UI (chỉ CLI/API). Nếu ghi audit thất bại sau khi đổi trạng thái, việc bù không hoàn tác hoàn toàn (có dòng audit bù, có thể gây mơ hồ).
- Caption/voiceover/hashtag không gửi sang LumReels; người tự dán khi đăng.
- Performance: người đăng tay và nhập số tay/CSV; không đọc analytics nền tảng. Khuyến nghị chỉ yếu/vừa, `insufficient_data` khi ít hơn `minSample` (mặc định 5) bài. Quy tắc phần trăm có điểm gián đoạn (giá trị `1` coi là 100%, `1.5` coi là 1,5%). Dòng chỉ số mới toàn `null` có thể che dòng cũ. Giới hạn upload CSV qua giao diện là 1 MB (CLI tới 5 MB).
- Cài đặt trong giao diện chưa hiển thị `maxRetries`.
- **Thư viện hiện mọi báo cáo trong `knowledgeDir` kể cả khi dữ liệu là demo**: nhãn SAMPLE chỉ hiện khi chủ đề tương ứng có trong dữ liệu (`seed --real`). Nạp `seed` (demo) với `knowledgeDir` mặc định thì các báo cáo mẫu đi kèm repo vẫn hiện trong Thư viện mà không có nhãn.
- Chủ đề demo có trạng thái `new` nên `score` bỏ qua: Trend Radar và Overview của bộ demo không có điểm cho tới khi bạn duyệt chủ đề (`npm run tm -- topic approve <id> --by <tên>` hoặc nút "Duyệt chủ đề" ở trang chủ đề). `research-weekly` cũng chỉ xử lý chủ đề đã `approved`.
- **File JSONL hỏng**: dòng hỏng được bỏ qua khi đọc, hiển thị ở `/api/overview.corruptLines` và mục sức khoẻ của báo cáo hằng ngày; mọi lần ghi lại cả file (rewrite) sao lưu trước ra `<file>.corrupt-<thời điểm>`. `exports.jsonl` hỏng thì export bị từ chối cho tới khi sửa tay. Không có lệnh `status` riêng trong CLI để xem việc này.
- **Ghi nhật ký có thể hỏng âm thầm ở mức giao diện**: nếu `runs.jsonl` không ghi được, kết quả job vẫn trả về với `persisted:false` (status ít nhất `partial`) và lỗi được log; lần chạy đó không hiện trong bảng lịch sử.
- `addNum` (cộng token/chi phí): một vế `null` (không biết) làm tổng `null`; chi phí `claude-cli` lấy từ `total_cost_usd` của envelope nếu có, nếu không là `null`.
- Chủ đề: bốn trạng thái `new`, `proposed`, `approved`, `archived`; không có đường quay lại từ `archived` trong giao diện.

## Roadmap (chưa làm)

- **Provider Ollama** (`llm.provider: "ollama"`, chỉ khi Ollama đang chạy) cho chi phí 0 mà vẫn có phân tích sâu hơn offline.
- **Đường làm mới chỉ số tài liệu** (cập nhật sao/điểm cho tài liệu đã có) để Growth thật sự đo được.
- **Lưu toàn văn/đoạn dài hơn** cho kiểm quote sâu hơn; kiểm "quote ủng hộ claim" bằng người hoặc model riêng.
- **Ghi token cho sinh ý tưởng/kịch bản** vào `runs.jsonl`, rồi đo thật chi phí để chốt số liệu.
- **SQLite** cho `storage/` nếu dữ liệu quá lớn (các lớp khác không phải đổi vì mọi truy cập đi qua `storage/`).
- **Reddit, Product Hunt**: chỉ khi bạn có credential và điều khoản cho phép; chưa có collector.
- **Xác minh thêm feed** (OpenAI, Google, Hugging Face, BAIR, Simon Willison, Import AI) và tìm feed thật cho các trang tài liệu (Google Search Central, Anthropic, x402, AP2, Stripe).
- Siết kiểm số trong script (số ≤ 20, số bằng chữ), thêm test thứ tự dòng chỉ số, làm rõ quy tắc phần trăm trong giao diện, thêm điều khiển `maxRetries` vào Cài đặt.
- Danh tính người duyệt có xác thực nếu từng dùng đa người dùng (hiện ngoài phạm vi).
