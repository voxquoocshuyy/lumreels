# Dựng video bằng LumReels

## Quy trình
1. Viết kịch bản, mở lại nguồn gốc, chấm bằng skill `video-viral-check` cho tới khi đạt, rồi chờ duyệt.
2. Đưa vào TRENDMIND: tạo bản nháp, gửi duyệt, duyệt, rồi `node trendmind/cli.mjs export <scriptId> --template <id> --duration 60 --by <tên>`. Lệnh chỉ tạo job, chưa render.
3. Tạo giọng đọc bằng skill `video-voice-gate`, rồi `.venv/bin/python tools/video/timeline.py jobs/<job>` ra mốc câu, phụ đề và độ dài video.
4. Viết `scene.tpl.html`, `sfx.json`, `brief.json` trong thư mục job, rồi `node tools/video/build.mjs <job>` ghép thành `scene/`. `tools/video/kit.js` có sẵn nhãn kênh, phụ đề, các kiểu vào hình.
5. Chụp nhiều mốc một ảnh: `node tools/video/snap.mjs jobs/<job>/scene 0,2,4 <ảnh ra> 6`. Lần đầu của job chạy preview trước: `node ../../engine/preview.mjs scene -o preview.jpg` (chạy trong thư mục job).
6. Gửi bản nghe thử, **chờ chủ kênh xác nhận đã nghe**, rồi `node tools/voice/cli.mjs render <job>`.
7. Kiểm tra độ dài hình và tiếng, giải mã, âm lượng, xem khung hình. Chuyển `out.silent.mp4` vào Thùng rác.

## Làm nhiều video một lượt
- Giọng: chạy hai luồng song song là vừa máy. Cảnh: mỗi cảnh một subagent sonnet, đề chung một file, đề riêng một file; người chính tự chụp lại và soát từng cảnh. Render lần lượt.
- Giọng này đọc "giục" thành "rục": đổi từ, đừng cố đọc lại.

## Môi trường
- Node 22 (`source ~/.nvm/nvm.sh && nvm use 22`).
- Máy không có lệnh `python`. **Thiếu `LUMREELS_PYTHON` thì video ra không tiếng**: đã xảy ra với video 01.
- `engine/vendor` hoặc `engine/fonts` thiếu: chạy `node engine/setup.mjs`, chép từ `node_modules`, không cần mạng.
- Mất tiếng nhưng còn bản cũ có tiếng và lời không đổi: ghép track tiếng cũ bằng `ffmpeg -c copy`, không cần render lại.

## Giọng VieNeu
Cách đọc từng loại từ và các bước nằm trong `.claude/skills/video-voice-gate/SKILL.md`.

- VieNeu hay **nuốt tiếng đầu tiên** của đoạn âm. Đã xác định ở video 03: câu "Ba: đọc điều khoản" mất chữ "Ba". Cách sửa: đọc kèm câu mồi rồi cắt bỏ.
- "AI agent" mỗi lượt đọc một kiểu, đa số sai. Phải tạo nhiều lượt và cho máy nghe chọn.
- Chủ kênh chọn cách đọc "AI agent" kiểu Anh: ây-ai ây-dần.
- Đo âm lượng, xem phiên âm hay dạng sóng **không** phát hiện được đọc sai. Phải chép lại lời bằng Whisper.

## Chọn mẫu
Có 163 mẫu trong `templates/catalog.json`, hướng dẫn ở `templates/guidance/<id>.md`. Mẫu ghi `narration: false` vẫn thêm lời đọc được.

| Mẫu | Hợp với |
|---|---|
| 048 Zine cắt dán | tin đồn, cắt ghép chữ (video 01) |
| 056 Màn hình máy tính 90s | công cụ, file, phần mềm (video 02) |
| 042 Bauhaus | lầm tưởng / sự thật xoay quanh một con số hoặc một chữ (video 09) |
| 136 Sticker tin nóng | tin nhanh, danh sách ngắn |
| 007 Truyện tin nhắn | chuyện có nhân vật trò chuyện, lật bằng một tin nhắn (video 04) |
| 108 Tem thư khui hộp | chuyện mua bán, bóc sự thật, chốt con số (video 03) |
| 146 Nhảy ải | top N, "đừng mắc lỗi này" |
| 113 Con dấu | quy trình từng bước, chuyện duyệt và xoá (video 05) |
| 138 Phổ âm | chuyện âm thanh, nghe lén (video 06) |
| 127 Đông Hồ | chuyện gia đình, Tết, mẹo thành nhiệm vụ (video 07) |
| 095 Bìa pulp | robot, tin khoa học viễn tưởng (video 08); file nặng khoảng 180 MB vì có hạt giấy |
| 120 Vở ô li | phép tính, đếm lại một con số (video 10) |
| 011 Giấy cắt dán | giải thích một ý, ít số liệu |

## Dựng bằng stickman (B6 Studio 62)
- Repo `stickman-video-director` nằm cạnh `lumreels`, môi trường Python ở `.venv` trong repo đó. Video 11 là mẫu tham khảo: cảnh, đạo cụ, nhạc và bản chỉnh engine nằm trong `jobs/261227170500-stickman-b6/stickman/`.
- Dùng thư viện native tự build. Lệnh `build.py` lỗi thiếu `cstdint` trên máy này; thêm `-isysroot` và `-isystem <SDK>/usr/include/c++/v1` thì được.
- Chạy trên bản chép riêng của `assets/b6/studio`, không sửa engine gốc. Render 33,6 giây ở 1080p mất khoảng 1 phút.
- Vẫn dùng `tools/voice` cho giọng và cổng nghe, `timeline.py` cho mốc. Không dùng nhạc kèm repo.
- Giấy trắng phải dùng chất liệu `glow`, chất liệu `paper` ra màu xám. Mỗi cảnh tối đa 600 vật.

## Bố cục
- Chữ chính nằm trong khoảng 150–1580 px theo chiều dọc, tránh mép phải nửa dưới.
- Khung 0,0 giây phải có hình mạnh, vì hay thành ảnh bìa.
- Không để cửa sổ hoặc khung trống quá 1 giây.
- Lần xem thử đầu của job mới phải chạy `engine/preview.mjs` trước, để thư viện được chép vào `scene/lib`.
