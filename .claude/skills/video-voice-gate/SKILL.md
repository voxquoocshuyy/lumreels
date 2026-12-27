---
name: video-voice-gate
description: Bắt buộc dùng trước khi render hoặc giao bất kỳ video nào có lời đọc trong lumreels ("dựng video", "render", "làm lại tiếng", "xuất final", "đổi giọng"). Tạo giọng đọc, cho máy nghe lại từng câu so với kịch bản, đưa người nghe thử và chờ xác nhận, rồi mới render bản final.
---

# Cổng giọng đọc cho video

Không render bản final khi giọng đọc chưa qua hai lớp: **máy nghe đúng từng câu** và **người nghe thử rồi xác nhận**. Video 02 và 03 từng bị giao với tiếng đọc sai vì chỉ đo âm lượng, không kiểm nội dung.

Không gọi thẳng `node cli.mjs render` cho video có lời đọc. Dùng `tools/voice/cli.mjs render`, lệnh này tự chặn khi chưa đủ điều kiện.

## Các bước

1. **Viết `lines.json`** trong thư mục job. `text` ghép lại phải đúng nguyên văn kịch bản đã duyệt. `say` là cách đọc, chỉ thêm khi cần. `aliases` khai cách máy có thể viết một tên riêng đọc đúng.
   ```json
   { "aliases": { "Citi": ["City"] },
     "lines": [ { "text": "Citi cũng vậy.", "say": "<en>City</en> cũng vậy." } ] }
   ```
2. **Tạo và chọn lượt đọc:** `node tools/voice/cli.mjs make <job> <job>/lines.json`. Lệnh đọc nhiều lượt, giữ lượt máy nghe đúng hoàn toàn. Chạy lại thì chỉ đọc lại câu còn sai.
3. **Còn câu SAI:** sửa `say` rồi chạy lại. Không sửa `text` cho khớp cái máy nghe được. Không thêm alias cho một cách đọc sai.
4. **Đặt mốc hình theo `dur`** trong `voice-report.json`, viết `scene/audio.json` với đúng `text`, `say`, `speaker` đã kiểm.
5. **Đưa người nghe:** `node tools/voice/cli.mjs preview <job>`, gửi `voice-preview.mp3` bằng SendUserFile kèm danh sách câu có tên riêng, số, tiếng Anh. **Dừng lại chờ trả lời.**
6. **Người xác nhận trong chat:** `node tools/voice/cli.mjs approve <job> --by "<tên>"`. Chỉ chạy sau khi người dùng nói đã nghe và đồng ý. Người chê câu nào: `make ... --only <số câu>` rồi quay lại bước 5.
7. **Render:** `node tools/voice/cli.mjs render <job>`. Lệnh kiểm cổng, render, rồi nghe liền cả file final. Báo lại cho người dùng các tiếng máy nghe chưa rõ.
   - Nhạc hoặc tiếng động che lời: hạ `gain` trong `scene/audio.json` (nhạc khoảng -25, tiếng động trùng đầu câu giảm thêm 8), chạy `LUMREELS_PYTHON=$PWD/.venv/bin/python node cli.mjs audio <jobId>` rồi `node tools/voice/cli.mjs final <job>`. Không cần render lại hình.
8. **Dọn:** chuyển `out.silent.mp4`, `versions/`, `voice-preview.mp3` vào Thùng rác, chỉ giữ `out.mp4`.

## Khi người dùng giao làm nhiều video rồi báo cáo một lần

Dùng `render <job> --cho-nghe`. Lệnh vẫn bắt máy nghe đúng từng câu, chỉ hoãn bước người nghe. File ra tên `out.CHO-NGHE.mp4`, `gate` vẫn báo chưa đạt. Báo cáo phải ghi rõ video nào chờ nghe. Không bao giờ tự chạy `approve` thay người. Người nghe xong thì `approve` tự đổi tên thành `out.mp4`, không cần render lại.

Việc duyệt kịch bản hoặc câu "dựng luôn" **không** thay cho xác nhận giọng đọc ở bước 6.

## Mẹo cách đọc

| Lỗi | Cách sửa |
|---|---|
| Mất tiếng đầu câu | `make` tự thêm câu mồi rồi cắt bỏ. Đừng gọi VieNeu trực tiếp |
| "AI" thành "ai" | `<en>A I</en>`. Trong một câu có cả "AI" và từ hỏi "ai": thêm dấu phẩy hoặc "..." để tách |
| "AI agent" méo | `<en>A I</en> agent`, để `make` thử nhiều lượt. Không bọc cả cụm trong một thẻ |
| SEO, GEO, KDD | `<en>s e o</en>`, `<en>g e o</en>`, `<en>k d d</en>` |
| "do agent" thành "đu" | viết `gio agent` |
| Số thập phân, năm | viết bằng chữ: `không phẩy năm phần trăm`, `hai không hai tư` |
| Câu quá ngắn, đọc vội | gộp với câu trước |

## Máy nghe sai nhưng người nghe đúng

Chỉ người dùng được chấp nhận: `node tools/voice/cli.mjs accept <job> <số câu> --by "<tên>" --note "<lý do>"`. Không tự chạy lệnh này.

## Cài đặt một lần

```bash
python3 -m venv .venv && .venv/bin/pip install vieneu faster-whisper
```
```bash
.venv/bin/python -c "from faster_whisper import download_model; download_model('large-v3-turbo', output_dir='.venv/models/whisper-large-v3-turbo')"
```
Mô hình khoảng 1,6 GB, hỏi người dùng trước khi tải.

## Kiểm công cụ

`node --test "tools/voice/*.test.mjs"`. Gặp lỗi đọc mới thì thêm vào test "lỗi thật".
