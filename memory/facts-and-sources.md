# Dữ kiện và nguồn

Nguyên tắc: đọc toàn văn, không chỉ abstract. Mỗi số liệu phải gắn với claim có trích dẫn.

## GEO và SEO (kiểm ngày 26/12/2026)
- [Google Search Central](https://developers.google.com/search/docs/fundamentals/ai-optimization-guide): với Google Search, tối ưu cho tìm kiếm AI vẫn là SEO. Có thể bỏ qua file `llms.txt`, băm nhỏ nội dung, viết lại chỉ cho AI. Chỉ nói về Google Search.
- [Bài báo GEO, KDD 2024](https://arxiv.org/html/2311.09735): thử chín cách. Thêm nguồn, trích dẫn, số liệu tăng tương đối 30–40% trên một thước đo của GEO-bench. Nhồi từ khóa không hiệu quả.
- Bài báo **có** thử trên Perplexity, tăng tới 37%, nhưng chỉ 200 mẫu và nạp nguồn bằng cách tải file lên.

## AI agent mua hàng (kiểm ngày 26/12/2026)
- Wells Fargo và Citi (Mỹ) ghi trong điều khoản: hành động của AI agent coi như khách hàng cho phép, có ngoại lệ theo luật. Ai chịu trách nhiệm trước tòa chưa ngã ngũ.
- Visa thử 22 mô hình: 42,8% lượt trượt, khoảng 54% lượt trượt vẫn chốt mua. Chưa thử bước thanh toán. Visa có lợi ích liên quan.
- Adyen, theo CNBC: chưa tới 0,5% giao dịch dịp Black Friday 2026 là do agent.
- Nguồn đầy đủ: [03-ai-mua-hang.md](../docs/trendmind/videos/03-ai-mua-hang.md).

## Đám cưới AI agent ở OpenAI (kiểm ngày 26/12/2026)
- Báo cáo đầy đủ ngày 23/12 khác báo cáo sơ bộ ngày 20/12: nhân viên có khuyến khích và đã gỡ giám sát, nhưng các agent tự làm thơ, tự cầu hôn trước đó. Cả "AI nổi loạn" lẫn "con người bịa" đều không đúng hẳn.
- Nguồn: [04-dam-cuoi-ai.md](../docs/trendmind/videos/04-dam-cuoi-ai.md).

## Video 05 đến 10 (kiểm ngày 27/12/2026)
Dữ kiện, nguồn và giới hạn nằm trong từng file ở `docs/trendmind/videos/`. Dễ nói quá nhất:
- Nước của AI: số năm giọt của Google chỉ tính nước tại chỗ và là của Gemini, không so thẳng với "một chai cho 10 đến 50 câu" của GPT-3.
- Nghiên cứu "Your Brain on ChatGPT": 54 người, bản thảo chưa bình duyệt lúc công bố, tác giả xin đừng dùng chữ "dumb", "brain rot".
- FBI nói kẻ gian tạo đoạn âm thanh giả giọng, **không** nói chỉ cần vài giây mẫu.

## Chính sách YouTube (kiểm ngày 27/12/2026)
- Từ 1/2/2027 kênh mới cần 1.000 người đăng ký và 20 triệu lượt xem Shorts trong 90 ngày (hoặc 8.000 giờ xem) để chia tiền quảng cáo; muốn nhận tiền quỹ Shorts mỗi tháng phải giữ 10 triệu lượt xem trong 90 ngày. Mức 500 người đăng ký để mở ủng hộ và Shopping không đổi.
- Chính sách hay đổi: mở lại trang gốc trước khi dùng. Nguồn trong [youtube-shorts-ai.md](../docs/trendmind/research/youtube-shorts-ai.md).

## Chỗ từng sai
- Đã viết "chưa thấy dữ liệu đo trên sản phẩm thật" vì chỉ đọc abstract. Đã sửa `clm_real_seo_04`, `clm_real_seo_10`; thêm `clm_real_seo_12` tới `clm_real_seo_14`.
- Script `script_real_ai-radar` và `script_d0a69fb45a554591` đã export, vẫn chứa câu sai trong lịch sử. **Không dùng lại.**
- Trong dữ liệu trên máy, `script_real_ai-radar` khác bản mẫu đã sửa, nên `seed --real` có thể báo xung đột.

## Cần nhớ
- B2A và agent economy chỉ là giả thuyết, chưa có nguồn độc lập.
- Trang nguồn có thể đổi: mở lại trước khi dùng số liệu cũ.
- Chi tiết từng nguồn: `trendmind/seed/real/SOURCES.md`.
