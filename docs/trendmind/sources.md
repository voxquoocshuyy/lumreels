# TRENDMIND — Nguồn dữ liệu

[← Về README](../../README.md)

Catalog nằm ở `trendmind/sources/catalog.json` và được đồng bộ vào `sources.json` mỗi khi CLI/server mở (idempotent, không ghi đè chỉnh sửa của người dùng; đổi URL của một nguồn thì nguồn đó mất `verified`/`enabled`).

## Quy tắc xác minh trước khi bật

Một nguồn chỉ được thu thập khi **`enabled` và `verified` và thuộc loại thu thập được** (feed `rss`/`atom`, hoặc API `hackernews`/`arxiv`/`github`). Không ghi URL feed từ trí nhớ: thêm xong phải chạy `source verify`, lệnh này tải thật và chỉ đánh dấu `verified` khi parse được ≥ 1 item; thất bại thì không đổi bản ghi. Feed tôn trọng `robots.txt`.

Độ tin cậy (0–100) = nền theo tier (1: 90, 2: 70, 3: 50) trừ `min(40, 8 × failCount)`, cộng tối đa +5 theo tỉ lệ thành công của ≥ 5 lần chạy gần nhất. Tier: 1 = tài liệu/blog chính thức, paper; 2 = báo/độc lập hoặc cộng đồng có kiểm duyệt; 3 = cộng đồng/ý kiến.

## Danh mục (sinh từ `catalog.json`)

| id | loại | tier | độ tin cậy nền | bật | đã xác minh | ghi chú |
|---|---|---|---|---|---|---|
| `hackernews` | api | 2 | 70 | có | có | API công khai có tài liệu (Firebase). |
| `arxiv` | api | 1 | 90 | có | có | API Atom công khai có tài liệu; tối đa 1 yêu cầu/3 giây. |
| `github` | api | 2 | 70 | có | có | REST API có tài liệu; token `GITHUB_TOKEN` (tuỳ chọn) nâng giới hạn tốc độ. |
| `feed-openai-news` | rss | 1 | 90 | không | không | URL chưa xác minh; chạy `source verify`. |
| `feed-google-blog-ai` | rss | 1 | 90 | không | không | URL chưa xác minh; chạy `source verify`. |
| `feed-huggingface-blog` | rss | 2 | 70 | không | không | URL chưa xác minh; chạy `source verify`. |
| `feed-bair-blog` | rss | 2 | 70 | không | không | URL chưa xác minh; chạy `source verify`. |
| `feed-simonwillison` | atom | 2 | 70 | không | không | URL chưa xác minh; chạy `source verify`. |
| `feed-import-ai` | rss | 3 | 50 | không | không | URL chưa xác minh; chạy `source verify`. |
| `page-google-search-central` | manual-page | 1 | 90 | không | không | Trang tài liệu (ai-seo-geo), chưa có feed đã biết: không thu thập được. |
| `page-anthropic-news` | manual-page | 1 | 90 | không | không | Trang tài liệu (ai-ecosystem / ai-agents), chưa có feed đã biết: không thu thập được. |
| `page-x402` | manual-page | 1 | 90 | không | không | Trang tài liệu (ai-wallet / agent-economy), chưa có feed đã biết: không thu thập được. |
| `page-ap2` | manual-page | 1 | 90 | không | không | Trang tài liệu (ai-wallet / agent-economy), chưa có feed đã biết: không thu thập được. |
| `page-stripe-blog` | manual-page | 2 | 70 | không | không | Trang tài liệu (ai-business / agent-economy), chưa có feed đã biết: không thu thập được. |
| `reddit` | api | 3 | 50 | không | không | Cần credential và rà soát ToS/giá API trước khi bật; chưa có collector. |
| `producthunt` | api | 3 | 50 | không | không | Cần credential và rà soát ToS trước khi bật; chưa có collector. |

Reddit và Product Hunt **tắt mặc định** và chưa có collector: chỉ bật khi bạn tự có credential và điều khoản cho phép.

Cột "đã xác minh" của 3 API là do catalog khai báo (API công khai có tài liệu, collector cố định trong code). Sáu feed RSS/Atom chưa được xác minh trong catalog: URL ghi sẵn là đề xuất cần `source verify`, không phải đã chạy thật.

## Đã chạy thật những gì

Chạy `collect-daily` thật (thư mục dữ liệu tạm, có mạng, không token GitHub; ghi trong báo cáo Task 14, 2026-12-12):

| Nguồn | Kết quả |
|---|---|
| `hackernews` | ok: lấy 7, thêm 7 |
| `arxiv` | ok: lấy 69, thêm 69 |
| `github` | partial: thêm 20 rồi chạm giới hạn tốc độ GitHub (không token) |
| Tổng | 96 tài liệu; `report-daily` và `schedule list` chạy được |

GitHub Search không token có giới hạn thấp: đặt `GITHUB_TOKEN` (biến môi trường hoặc `.env`, không bao giờ log) để nâng giới hạn. Collector GitHub không scrape trang trending (không có API chính thức); "tăng sao" tính từ snapshot `doc-metrics.jsonl` do bước chấm điểm ghi.

Bộ báo cáo/kịch bản MẪU (`seed --real`) dựng từ 26 trang nguồn mở thật, đã kiểm thủ công bằng cách so đoạn trích với trang tại thời điểm thu thập; nhật ký ở `trendmind/seed/real/SOURCES.md`. "Đã xác minh" ở đó chỉ nghĩa trang viết đúng như đoạn trích, không nghĩa nội dung đúng. Các bản ghi này mang nhãn SAMPLE, chưa được người duyệt.

## Thêm một nguồn

```bash
source ~/.nvm/nvm.sh && nvm use 22
npm run tm -- source add https://example.org/feed.xml --name "Tên nguồn" --tier 2 --type rss   # type: rss|atom|api|manual
npm run tm -- source verify <id>      # tải thật, parse >= 1 item mới đánh dấu verified
# rồi bật trong giao diện (màn "Nguồn dữ liệu") — nguồn mới luôn tắt và chưa xác minh
npm run tm -- collect --source <id>   # thử thu thập một nguồn
npm run tm -- source list             # xem tier, độ tin cậy, verified/enabled, failCount
```

URL phải là http(s) và không trỏ vào địa chỉ nội bộ; trùng URL (sau chuẩn hoá) bị từ chối. Mọi lỗi thu thập được ghi vào `runs.jsonl` (job `collect:<id>`) và `failCount`/`lastError` của nguồn, không nuốt im lặng. Để đưa nguồn vào catalog dùng chung, thêm một mục vào `trendmind/sources/catalog.json` với `enabled:false`, `verified:false` rồi chạy `source verify` trước khi bật (có test kiểm catalog).
