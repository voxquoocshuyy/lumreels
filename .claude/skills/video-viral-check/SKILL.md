---
name: video-viral-check
description: Bắt buộc dùng khi lên kế hoạch hoặc viết kịch bản video short trong lumreels ("làm video mới", "lên kịch bản", "tìm trending", "video này có viral không"). Chấm tiềm năng lan truyền của kịch bản so với đúng thời điểm hiện tại; điểm thấp thì research và sửa lại kịch bản trước khi đưa người duyệt.
---

# Chấm độ viral của kịch bản

Chỉ đưa kịch bản cho người dùng duyệt khi `node tools/viral/cli.mjs gate <brief>` báo ĐẠT. Điểm dùng để **so và sửa kịch bản**, không phải dự đoán lượt xem. Luôn nói rõ điều này khi báo điểm.

## Các bước

0. **Chọn format trước khi chọn tin:** chạy `node tools/viral/cli.mjs report`. Có dòng `LẶP` thì video mới phải đổi đúng chỗ đó (format, độ dài hoặc kiểu kết). Bốn format và lý do: `docs/trendmind/research/youtube-shorts-ai.md`. Tìm trending ở cả ba trụ cột (AI Agent, công cụ và tin, AI với con người), không chỉ tin nóng.
1. **Tìm tín hiệu hiện tại** (mọi con số đo trong 48 giờ):
   - WebSearch chế độ `extended`, tiếng Việt và tiếng Anh, tìm diễn biến **mới nhất**, không chỉ tin đầu tiên.
   - `node tools/viral/cli.mjs hn "<từ khoá>" 7`.
   - Lượt xem video cùng chủ đề: `node tools/viral/cli.mjs youtube <id,...>` khi có `YOUTUBE_API_KEY`. Không có key thì mở từng video trong trình duyệt và ghi lại số. **Không tải trang video bằng `curl` hay script**, kể cả trang `/watch`.
   - Sheet hook/outro của chủ kênh: `memory/hook-outro.md`.
   - **Không dùng script đọc trang kết quả tìm kiếm của YouTube** (`/results`): `robots.txt` cấm.
2. **Tìm khoảng trống:** phần nào của câu chuyện chưa ai kể bằng tiếng Việt? Mở nguồn gốc, đọc toàn văn. Góc tốt thường nằm trong bản cập nhật hoặc báo cáo đầy đủ mà các video khác bỏ qua.
3. **Viết kịch bản** rồi ghi brief vào `docs/trendmind/videos/viral/<số>-<tên>.json` (mẫu: `04-dam-cuoi-ai.json`).
4. **Chấm mù bốn mục cảm tính** `curiosity`, `clarity`, `relatable`, `plain`. Người viết không tự chấm. Giao một subagent `model: "sonnet"` đóng vai người xem, đưa kịch bản mới lẫn với một bản cũ và một bản nháp, không nói bản nào là bản mới. Ghi đúng điểm và lý do họ cho.
5. **Chấm:** `node tools/viral/cli.mjs gate <brief>`.
6. **CHƯA ĐẠT thì làm lại**, theo mục mất nhiều điểm nhất:

   | Yếu ở | Làm gì |
   |---|---|
   | Nhu cầu, Độ mới | Research lại: tìm diễn biến mới hơn, góc khác, hoặc đổi chủ đề |
   | Khoảng trống | Đổi góc kể |
   | Hook | Viết 3 hook khác nhau, chấm cả ba |
   | Giữ chân | Thêm bẻ lái trước 45% video, chẻ câu dài, rút còn 170-190 từ |
   | Tương tác | Câu hỏi trả lời được bằng một chữ hoặc một số |
   | Hợp người xem | Bỏ thuật ngữ, nối với việc người xem gặp hằng ngày |

   Sửa xong phải chấm mù lại. Tối đa 3 vòng. Vẫn chưa đạt thì nói thẳng với người dùng và đề nghị đổi chủ đề. Không sửa trọng số, ngưỡng hay điểm giám khảo để cho qua.
7. **Báo người dùng:** tổng điểm, điểm từng mục, điểm bản nháp trước và sau khi sửa, điều chưa kiểm được. Rồi chờ duyệt.

## Điều kiện đạt

- Tổng từ 65/100, đồng thời chủ đề từ 25/50 và kịch bản từ 32/50. Hai sàn riêng để tin nóng không cứu kịch bản nhạt.
- Không có lỗi cứng: lời phóng đại, hook dưới nửa điểm, nhu cầu quá thấp.
- Có ít nhất một nguồn gốc. Không đánh đổi độ đúng lấy điểm viral.
- Điểm hết hạn sau 48 giờ (7 ngày nếu `evergreen: true`). Quá hạn mà chưa render thì đo lại tín hiệu và chấm lại.

## Sau khi đăng

- Điền `ngay_dang`, `url` vào `docs/trendmind/videos/so-video.csv`. Video mới thêm một dòng ngay khi render xong.
- Chủ kênh đưa số từ YouTube Studio ở mốc `24h`, `7d`, `28d`: thêm vào `docs/trendmind/videos/so-chi-so.csv`. Ô không có số thì để trống, không điền 0, không đoán.
- `node tools/viral/cli.mjs report 7d` cho trung vị theo format, trụ cột, độ dài. Dưới 5 video thì không kết luận.
- Khi có từ 5 video có số đo, so điểm đã chấm với kết quả rồi mới chỉnh trọng số trong `tools/viral/score.mjs`.

## Trước khi đăng (chủ kênh đăng, Claude chỉ nhắc)

- Giọng đã được người nghe xác nhận, file tên `out.mp4`.
- Có cần bật khai báo "AI use" không: hoạt hình không giống thật thì không bắt buộc; cảnh trông như thật, người thật bị làm giả, cảnh quay thật bị sửa, nhạc AI là nội dung chính thì **phải bật**.
- Phần mô tả có nguồn, và có ghi xung đột lợi ích nếu nói về Anthropic hoặc Claude.

Kiểm công cụ: `node --test "tools/viral/*.test.mjs"`.
