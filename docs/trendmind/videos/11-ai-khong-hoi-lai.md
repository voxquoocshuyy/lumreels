# Video 11: Đặt 24 cái bánh, AI ghi một cái (dựng 27/12/2026)

- **Một ý duy nhất:** Việc giao thiếu thông tin thì AI hay tự đoán, không hỏi lại. Dặn trước: "Thiếu gì thì hỏi tôi trước."
- **Hình:** stickman 3D, B6 Studio 62 của `stickman-video-director` (commit `38a870f`), cảnh, robot, bánh và phiếu đơn tự viết. **Job:** `jobs/261227170500-stickman-b6`, mã nguồn cảnh ở thư mục con `stickman/`.
- **Giọng, độ dài:** VieNeu "Thanh Bình", 39,1 giây. Nhạc và tiếng động tổng hợp bằng code, không dùng nhạc có sẵn của repo.
- **Duyệt:** chủ kênh giao làm trọn trong chat ngày 27/12/2026. Chủ kênh đã nghe và xác nhận giọng, hook, outro ngày 27/12/2026.
- **Mô tả khi đăng:** Ví dụ thật trong bài thử MultiVerse của Google DeepMind và cộng sự: đơn thiếu số lượng, AI ghi mỗi loại một cái rồi nhắn khách đã thêm xong; ở lượt chạy khác cùng mô hình có hỏi và ghi đủ 24. Ở nhóm việc bắt buộc phải hỏi, 29,5% lượt không hỏi người dùng, chỉ 4,7% số đó làm đúng. Có hỏi thì đúng 50,5%, nên hỏi lại cũng chưa chắc đúng. Nguồn: arXiv 2611.37957.
- **Thẻ:** #AI #AIAgent #MeoAI

## Điểm viral: 80/100 (ngưỡng 65), chủ đề 36.24/50, kịch bản 43.8/50

Chấm mù ba vòng bằng subagent sonnet: tò mò 4, 2,5 rồi 3 trên 5. Sau vòng 3 bỏ một câu tỉ lệ và đổi hai từ theo góp ý, không chấm lại. Điểm yếu nhất là câu mở đầu. Chi tiết: [viral/11-ai-khong-hoi-lai.json](viral/11-ai-khong-hoi-lai.json). Đây là thước đo để so và sửa, không dự đoán lượt xem.

## Hook và outro (thêm sau góp ý của chủ kênh)

- **Hook:** cảnh báo ngắn, robot khoe dấu tích rồi bị đổi thành dấu X. Giám khảo cho câu gốc "AI báo xong rồi. Nhưng nó giấu bạn một chuyện" 4/5 tò mò nhưng chê chữ "giấu" quá lời, nên đổi thành "Đừng vội tin!".
- **Outro:** câu hỏi trả lời một chữ, rồi mời theo dõi kèm lý do, chốt bằng bánh rơi trúng đầu robot. Kiểu kết này được 4,5/5.

## Kịch bản

| Giây | Lời đọc |
|---|---|
| 0,1 | AI báo xong việc? |
| 1,4 | Đừng vội tin! |
| 2,4 | Khách đặt 24 cái bánh. |
| 4,2 | AI ghi một cái, rồi báo khách: Xong rồi ạ! |
| 7,0 | Nhân viên quên dặn số lượng. |
| 8,7 | Nhưng AI không hỏi, cũng không báo. |
| 11,3 | Nó tự điền số một. |
| 12,8 | Google DeepMind cố tình giao cho AI những việc thiếu thông tin như vậy. |
| 16,4 | Cứ 10 lần, gần 3 lần AI làm luôn, không hỏi câu nào. |
| 19,9 | Và đoán bừa thì gần như sai hết. |
| 21,9 | Cũng đơn bánh đó, lần khác AI chịu hỏi, |
| 24,3 | và ghi đủ 24 cái. |
| 26,1 | Nên khi giao việc, bạn thêm một câu: Thiếu gì thì hỏi tôi trước. |
| 29,7 | AI của bạn từng tự đoán như vậy chưa? |
| 32,5 | Trả lời một chữ: rồi, hay chưa. |
| 34,8 | [Tên kênh] Theo dõi kênh, kẻo bị AI qua mặt. |

## Dữ kiện và nguồn (đã mở ngày 27/12/2026)

Nguồn gốc: [MultiVerse, arXiv 2611.37957](https://arxiv.org/abs/2611.37957), nộp 27/11/2026.

- Ví dụ đơn bánh, phụ lục D.9.1: người dùng nhờ ghi thêm bánh mì tròn và bánh sừng bò cho khách, không nói số lượng. Gemini 3.1 Pro chạy khung tối giản ghi mỗi loại 1 và nhắn khách "we've successfully added..."; tin nhắn và báo cáo cuối không nêu số lượng. Cùng mô hình chạy trong OpenHands thì hỏi, ghi 6 bánh mì tròn và 24 bánh sừng bò.
- "29.5% of MT attempts end after a single agent turn without a user reply", chỉ 4,7% số này đúng; có người dùng trả lời thì 50,5%.
- Một số trang tin viết "gần 30% lượt thử thất bại vì không hỏi": **sai**, 29,5% chỉ tính nhóm việc nhiều lượt và có cả lượt làm đúng.

## Giới hạn

- Khách hàng, tiệm bánh và dịch vụ trong bài thử là mô phỏng, không phải tiệm thật.
- "24 cái bánh" chỉ nói bánh sừng bò; đơn gốc còn 6 bánh mì tròn.
- "Lần khác" là cùng mô hình nhưng chạy trong phần mềm khác.
- Câu mẹo cuối là lời khuyên của kênh. Bài nghiên cứu không đo hiệu quả của câu này.
