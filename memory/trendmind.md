# TRENDMIND

Nền tảng trong `trendmind/`: thu thập nguồn, nghiên cứu có bằng chứng, chấm điểm xu hướng, viết kịch bản tiếng Việt, người duyệt, export sang LumReels.

- Đã xây xong 16 task. Test: 609/609 pass ngày 26/12/2026, `node --test "trendmind/test/**/*.test.mjs"`.
- Mở giao diện: `npm run tm -- serve`, địa chỉ http://127.0.0.1:4500.
- Dữ liệu ở `trendmind/data/`, bị gitignore, chỉ có trên máy này.
- Tài liệu: `docs/trendmind/`. Quy tắc: `CLAUDE.md`. Nhật ký xây dựng, nếu còn: `.superpowers/sdd/2026-12-12-trendmind/progress.md`.

## Giới hạn
- Chưa từng chạy sinh nội dung thật bằng `claude` CLI từ TRENDMIND, nên chưa có số liệu chi phí.
- Export chỉ nhận 30, 45 hoặc 60 giây.
- Trích dẫn chỉ được đối chiếu với tiêu đề và đoạn trích tối đa 500 ký tự.
- Script đã export không sửa được: phải tạo bản sửa, duyệt lại, export lại.

## Việc còn lại
- Thêm test cho hai sửa đổi: `/api/library` báo file hỏng, và export dở vẫn giữ `jobId`.
- Thêm test exit code của `run-due`.
- Người xác nhận lại các claim `verified_fact` trong dữ liệu mẫu.
