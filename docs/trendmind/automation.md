# TRENDMIND — Tự động hoá

[← Về README](../../README.md)

Hệ thống **không tự chạy nền**. Bạn gọi `run-due` đều đặn từ cron/launchd; nó chạy các job đã bật và đến hạn. Không job nào đăng bài, đổi trạng thái script hay gọi export: **không có tự đăng bài**.

## Cấu hình lịch

Trong `trendmind.config.json` (sao chép từ `trendmind.config.example.json`, file thật bị gitignore):

```json
{
  "timezoneOffsetMinutes": 0,
  "automation": { "researchMaxTopicsPerRun": 5, "retryMinutes": 15 },
  "schedules": {
    "collect-daily":      { "cron": "0 6 * * *",  "enabled": false },
    "report-daily":       { "cron": "30 6 * * *", "enabled": false },
    "research-weekly":    { "cron": "0 7 * * 1",  "enabled": false, "maxRetries": 3 },
    "ideas":              { "cron": "0 8 * * 1",  "enabled": false },
    "refresh":            { "cron": "0 5 * * *",  "enabled": false },
    "performance-report": { "cron": "0 9 * * 1",  "enabled": false }
  }
}
```

Mặc định mọi job **tắt**; bật trong file hoặc ở màn Cài đặt (có kiểm cron, báo lỗi ngay). Xem trạng thái: `npm run tm -- schedule list`.

### Ngữ nghĩa cron

- 5 trường: phút giờ ngày-trong-tháng tháng ngày-trong-tuần. Hỗ trợ số, `*`, danh sách `a,b`, khoảng `a-b`, bước `*/n` và `a-b/n`. Thứ 0–7 (0 và 7 đều là Chủ nhật). **Không** hỗ trợ tên (`MON`, `JAN`): bị từ chối lúc nạp config.
- Múi giờ: **UTC cộng `timezoneOffsetMinutes`** (ví dụ giờ Việt Nam: `420`). Không xử lý DST.
- Khi cả ngày-trong-tháng và ngày-trong-tuần đều bị giới hạn (không bắt đầu bằng `*`): khớp nếu **một trong hai** khớp (OR, như cron truyền thống).
- Đến hạn khi giờ chạy theo lịch gần nhất (≤ bây giờ) muộn hơn lần chạy thành công gần nhất. Job chưa từng chạy: đến hạn nếu có giờ chạy trong 24 giờ qua (bù một lần).
- Quét tối đa 1500 ngày (đủ cho 29/2); cron không có lần chạy trong khoảng đó coi như không đến hạn.

## Các job

| Job | Làm gì |
|---|---|
| `collect-daily` | Chạy tuần tự mọi nguồn `enabled` + `verified` + thu thập được. `error` chỉ khi mọi nguồn đều thất bại hoàn toàn; còn nguồn lưu được thì `partial`. Ghi thêm một dòng `collect:<id>` mỗi nguồn. |
| `report-daily` | Ghi `<knowledgeDir>/reports/<YYYY-MM-DD>.md`: chủ đề biến động điểm, tài liệu mới 24 giờ, sức khoẻ nguồn (kèm file JSONL hỏng, job lỗi 24 giờ, `retry_exhausted`), chủ đề chờ duyệt, kịch bản `pending_approval`. Chuỗi ngoài đều được thoát; bản ghi DEMO gắn nhãn. |
| `research-weekly` | Với tối đa `researchMaxTopicsPerRun` chủ đề **đã duyệt** có tài liệu mới hơn lần nghiên cứu trước: chạy `deep` (và `verify` nếu ≥ 2 tài liệu). Ghi claim đã qua validator. Với provider `offline` chỉ tạo claim `inference` trích xuất (độ tin cậy thấp); phân tích thật cần provider LLM. |
| `ideas` | Sinh ý tưởng (trạng thái `new`) cho tối đa `researchMaxTopicsPerRun` chủ đề đã duyệt, có claim, chưa có ý tưởng trong 7 ngày. Không sinh kịch bản. |
| `refresh` | Chấm lại điểm mọi chủ đề `approved`/`proposed` có tài liệu (ghi dòng điểm mới và snapshot chỉ số tài liệu). Không tải lại trang. |
| `performance-report` | Nếu có chỉ số: ghi `<knowledgeDir>/reports/performance-<ngày>.md` (khuyến nghị tham khảo, kèm cảnh báo mẫu nhỏ). Không có dữ liệu thì bỏ qua. Không đổi trọng số chấm điểm. |

**Duyệt chủ đề (B1):** chủ đề có trạng thái `new|proposed|approved|archived`. Chỉ `approved` được `research-weekly`/`ideas` xử lý. Duyệt bằng `npm run tm -- topic approve <id> --by <tên>`, `POST /api/topics/:id/approve` hoặc nút "Duyệt chủ đề" (tên người duyệt tự khai, loại `human`).

Chạy tay một job, bỏ qua lịch: `npm run tm -- run <job>` (hoặc nút "Chạy ngay" trong Cài đặt).

## run-due, khoá và thử lại

`npm run tm -- run-due` (không tham số):
1. Giữ khoá `run-due.lock` trong thư mục dữ liệu; nếu đã có `run-due` khác chạy thì thoát ngay ("bỏ qua lần này"). Hai lần gọi chồng nhau là an toàn.
2. Duyệt từng job: bỏ qua nếu tắt, chưa đến hạn, đang chờ thử lại, hoặc đã hết hạn mức thử lại.
3. Mỗi job còn giữ khoá `run-<job>.lock` (dùng chung với nút "Chạy ngay" và `run`); job đang chạy nơi khác thì bị bỏ qua, không ghi dòng runs.
4. Job lỗi (`error`) được thử lại sau tối thiểu `automation.retryMinutes` (mặc định 15). Tối đa `1 + schedules.<job>.maxRetries` (mặc định 3 → 4 lần lỗi) kể từ giờ chạy theo lịch gần nhất; hết hạn mức thì chờ lần chạy theo lịch kế tiếp. Lần chạy tay bị lỗi cũng được tính vào hạn mức này.
5. `partial` được coi là đã chạy (không thử lại ngay). `partial` gồm cả: lần chạy không ghi được `runs.jsonl` (`persisted:false`), `refresh` có chủ đề LLM lùi về luật hoặc cảnh báo snapshot, `research-weekly` có workflow partial/bị từ chối claim. Lỗi lấy khoá chạy (không phải tranh chấp) trả `error`, không phải `busy`.
6. `run`/`run-due` in cảnh báo cho job `partial`, in lý do bỏ qua (trừ `disabled`/`not_due`) và thoát 1 nếu có job `retry_exhausted`. Nút "Chạy ngay" hiện status/lỗi trả về khi không `ok`.

Khoá của tiến trình đã chết (pid không còn sống) hoặc cũ hơn 6 giờ được thu hồi qua giao thức claim có kiểm tra; không cần xoá tay trong điều kiện thường.

### Mã thoát

| Lệnh | 0 | 1 |
|---|---|---|
| `run <job>` | `ok` hoặc `partial` | `error`, hoặc job không tồn tại / tham số sai |
| `run-due` | không job nào `error`/`retry_exhausted` (kể cả "không có job đến hạn", bị khoá) | có ít nhất một job `error` hoặc `retry_exhausted`, hoặc lỗi cấu hình |

## Gọi từ launchd (macOS)

`~/Library/LaunchAgents/vn.trendmind.rundue.plist` (thay `/DUONG/DAN/lumreels`; launchd không có `nvm` nên dùng shell đăng nhập):

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>vn.trendmind.rundue</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/zsh</string><string>-lc</string>
    <string>source ~/.nvm/nvm.sh &amp;&amp; nvm use 22 &gt;/dev/null &amp;&amp; cd /DUONG/DAN/lumreels &amp;&amp; npm run tm -- run-due</string>
  </array>
  <key>StartInterval</key><integer>900</integer>
  <key>StandardOutPath</key><string>/DUONG/DAN/trendmind-rundue.log</string>
  <key>StandardErrorPath</key><string>/DUONG/DAN/trendmind-rundue.log</string>
</dict>
</plist>
```

```bash
launchctl load ~/Library/LaunchAgents/vn.trendmind.rundue.plist     # nạp
launchctl unload ~/Library/LaunchAgents/vn.trendmind.rundue.plist   # gỡ
```

## Gọi từ crontab

Node mặc định của máy có thể là 20 và cron không nạp `nvm`: phải `source` nvm và `nvm use 22` trong chính dòng lệnh (hoặc dùng đường dẫn tuyệt đối tới Node 22).

```cron
*/15 * * * * /bin/zsh -lc 'source ~/.nvm/nvm.sh && nvm use 22 >/dev/null && cd /DUONG/DAN/lumreels && npm run tm -- run-due' >> /DUONG/DAN/trendmind-rundue.log 2>&1
```

Cron/launchd chạy `run-due` mỗi 15 phút là đủ vì `run-due` tự quyết job nào đến hạn. Cần cả `TRENDMIND_DATA_DIR` hay `TRENDMIND_CONFIG_PATH` thì đặt trong dòng lệnh. Khoá API đặt trong `.env` ở gốc repo (nạp tự động), không viết vào crontab/plist.

## Báo cáo ở đâu

- `trendmind/knowledge/reports/<ngày>.md` và `performance-<ngày>.md` (hoặc `<knowledgeDir>/reports/`). Thư mục này **gitignore** như `data/`.
- Lịch sử chạy: `runs.jsonl`, xem trong Cài đặt (các lần chạy gần đây) hoặc `schedule list`.

## Không tự đăng bài

Không job nào chạm nền tảng mạng xã hội. Kịch bản luôn dừng ở `draft`/`pending_approval` cho tới khi một người duyệt trong giao diện; export chỉ tạo job LumReels `manual`; việc đăng do người làm tay rồi ghi nhận lại.
