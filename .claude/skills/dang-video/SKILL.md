---
name: dang-video
description: Dùng khi người dùng nói "đăng video", "đăng đi", "up video", "tải lên", "hẹn giờ đăng", "publish", "đăng video 04", "đăng video hôm nay" trong lumreels. Tự hiểu là đăng lên CẢ YouTube Shorts và TikTok bằng Claude in Chrome (trình duyệt Chrome thật của người dùng), theo lịch và nội dung đã soạn trong hồ sơ kênh.
---

# Đăng video lên YouTube và TikTok bằng Chrome

"Đăng video" luôn nghĩa là **cả hai nền tảng**, bằng **Claude in Chrome** (`mcp__claude-in-chrome__*`). Không dùng trình duyệt trong app, Zernio hay API, trừ khi người dùng yêu cầu.

Thông tin riêng của kênh (tên, địa chỉ hai kênh, hồ sơ Chrome cần chọn, lịch, tiêu đề, mô tả, thẻ) nằm ở `docs/trendmind/kenh/ho-so-kenh.md`. File này không có trong git. Thiếu file thì hỏi người dùng, không đoán.

## 1. Chọn đúng video

- Người dùng nêu số video hoặc ngày: lấy đúng video đó. Chỉ nói "đăng video": lấy video kế tiếp trong lịch chưa có `url` ở `docs/trendmind/videos/so-video.csv`.
- Giờ: theo lịch. Giờ đã qua thì hỏi muốn đăng ngay hay dời, không tự đăng ngay.
- Kiểm câu "Video tới…" ở cuối: video được hẹn phải đăng ngay sau đó.
- Câu "đăng video" của người dùng là sự đồng ý cho **video đó**, trên hai kênh, với nội dung đã soạn. Không hỏi lại. Chỉ hỏi khi có hai cách hiểu, khi nội dung phải khác bản đã soạn, hoặc khi nền tảng cảnh báo.

## 2. Chuẩn bị file

```bash
node tools/video/nen.mjs <job> <thư mục tạm>
```

Lệnh chặn khi giọng chưa được người nghe xác nhận, nén xuống dưới 10 MB (giới hạn tải file của Chrome) và đo độ giống bản gốc. SSIM dưới 0,98 thì dừng, nhờ người dùng kéo file gốc `out.mp4` vào trang tải lên. Không chép bản nén vào dự án.

Bị chặn vì chưa nghe giọng: gửi bản nghe thử và chờ. Không tự `approve`.

## 3. Mở Chrome

Nạp một lần: `tabs_context_mcp, navigate, computer, find, file_upload, browser_batch, resize_window, tabs_close_mcp, select_browser, switch_browser, javascript_tool`.

- Nhiều Chrome đang kết nối: hỏi người dùng bằng AskUserQuestion, hoặc `switch_browser` để họ bấm Connect.
- Mở tab mới. Cửa sổ hẹp dưới 1200px làm nút nằm ngoài màn hình: `resize_window` 1400×950 rồi tải lại trang.
- Trang đòi đăng nhập, mã xác minh hoặc CAPTCHA: người dùng tự làm. Không nhập mật khẩu, không giải CAPTCHA.
- Kiểm ảnh đại diện góc phải đúng kênh trước khi tải lên. Sai kênh thì dừng.
- File: tìm `input type=file` bằng `find` rồi `file_upload`. Không bấm nút chọn file.

## 4. YouTube Studio

Mở `https://studio.youtube.com/channel/<mã kênh>/videos/upload?d=ud`.

| Mục | Giá trị |
|---|---|
| Tiêu đề | bản đã soạn, kết bằng ` #Shorts ` |
| Mô tả | bản đã soạn, dòng "Nguồn: …", dòng "Hình và giọng đọc có dùng AI.", rồi thẻ |
| Đối tượng | Không dành cho trẻ em |
| Hiện thêm → Sử dụng AI | Có (giọng đọc AI nghe như thật) |
| Ngôn ngữ | Tiếng Việt |
| Danh mục | Khoa học và công nghệ |

Gõ dấu cách sau mỗi thẻ để đóng gợi ý. Tiếp → Tiếp → đọc kết quả Kiểm tra → Tiếp → **Lên lịch**. Chọn ngày trước, bấm vào ô giờ, bôi đen, gõ giờ, Enter. Múi giờ GMT+7. Chụp màn hình đối chiếu ngày giờ rồi mới bấm Lên lịch. Lưu link video trong hộp xác nhận.

Có vấn đề bản quyền: dừng, báo người dùng.

## 5. TikTok Studio

Mở `https://www.tiktok.com/tiktokstudio/upload?from=webapp&tab=video`.

1. Hộp "Turn on automatic content checks": Cancel (đó là cài đặt cả tài khoản). Hộp giới thiệu: Got it.
2. Mô tả: xoá tên file, gõ một đoạn liền gồm tiêu đề, mô tả, nguồn; rồi gõ từng thẻ, chờ 2 giây giữa các thẻ.
3. When to post → **Schedule** → Allow. Chọn giờ và phút trong bảng, kiểm lại ô hiện đúng.
4. Who can see: Everyone. Show more → bật **AI-generated content** → Turn on.
5. Checks: bật Music copyright check và Content check lite cho riêng video.
6. **Chờ cả hai báo "No issues found"** (tới khoảng 15 phút, chờ bằng lệnh nền). Bấm Schedule sớm sẽ hiện hộp "Post now": bấm **Cancel**, vì có thể đăng ngay.
7. Bấm Schedule. Danh sách bài hay trống lúc đầu: chờ 8 giây, tải lại `/tiktokstudio/content`.

## 6. Xác nhận và ghi lại

- Mở danh sách bài ở **cả hai** nơi, thấy đúng tiêu đề và giờ mới được báo xong. Bấm hai lần có thể tạo bài trùng: chưa chắc thì xem danh sách, không bấm lại.
- `docs/trendmind/videos/so-video.csv`: điền `ngay_dang`, `url`. Lịch trong hồ sơ kênh: ghi "đã hẹn giờ cả hai kênh".
- Đóng các tab đã mở.
- Báo người dùng: giờ từng kênh, link, cài đặt khác thường nếu có, video kế tiếp còn thiếu gì.

Một kênh xong, một kênh lỗi: nói rõ kênh nào đã hẹn, không gỡ kênh đã xong.

## Không làm

- Không bật quảng cáo, Promote, kiếm tiền, cộng tác, hay đổi cài đặt tài khoản.
- Không đổi tên hiển thị TikTok (chỉ đổi được 7 ngày một lần).
- Không xoá bài đã đăng khi chưa được đồng ý.
- Không trả lời bình luận thay người dùng khi chưa được yêu cầu.
