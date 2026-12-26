# TRENDMIND — Chi phí

[← Về README](../../README.md)

## Thành thật về số liệu

**Chưa có số đo thực tế về token hay chi phí.** Trong suốt quá trình phát triển chưa từng có lần gọi LLM thật nào: lệnh `claude` ở môi trường phát triển báo `Not logged in`, và chưa dùng `ANTHROPIC_API_KEY`. Mọi bài kiểm thử LLM dùng provider giả. Vì vậy tài liệu này **không đưa ước tính tiền** (số "vài cent/ngày", "vài USD/tuần" trong bản thiết kế ban đầu là phỏng đoán, chưa đo, và đã bị bỏ). Hãy tự đo theo hướng dẫn dưới đây trước khi bật lịch tự động.

Những thứ có thể nói chắc:
- Hạ tầng: 0 (chạy trên máy cá nhân, không server, không Docker).
- Thu thập (HN, arXiv, GitHub, RSS): không gọi LLM; API công khai. `GITHUB_TOKEN` tuỳ chọn, miễn phí.
- Provider `offline`: không mạng, token = 0, `costUsd = 0`.
- Provider `claude-cli`: tính vào gói Claude Code đang đăng nhập; `costUsd` luôn `null` (CLI không trả chi phí quy đổi), chỉ có token.
- Provider `anthropic`: trả theo token; `costUsd` do TRENDMIND tính từ bảng giá trong `generator/config.mjs` (`costOf`).
- Dựng video: chi phí của LumReels, xem [docs/CHI-TIET.md](../CHI-TIET.md). Export chỉ tạo job `manual`, không gọi Claude/API trả phí.

## Cách usage được ghi lại

Mỗi lần gọi `llm.complete` trả `usage = {inTokens, outTokens, costUsd}` (cộng dồn cả lần thử lại; `null` nếu provider không biết). Các nơi ghi vào `runs.jsonl` (mỗi dòng là một JobRun, trường `stats`):

| Dòng `job` | Có token? | Trường |
|---|---|---|
| `research:<workflow>` (discover, deep, verify, ...) | có | `stats.inTokens`, `stats.outTokens`, `stats.costUsd`, `stats.provider` |
| `score` | có (chỉ khi provider không phải offline) | như trên |
| `research-weekly` (job tự động) | có, là tổng của các dòng `research:*` mà chính lần chạy đó đã ghi (đừng cộng cả hai) | `stats.inTokens/outTokens/costUsd` |
| `collect:<id>`, `collect-daily`, `refresh`, `report-daily`, `performance-report` | không dùng LLM trực tiếp (`refresh` chấm điểm lại, token nằm ở dòng `score`) | — |
| `ideas` (job) và `content ideas`/`content script` | **chưa ghi token**: `generateIdeas`/`generateScript` bỏ qua `usage` | — |

Lưu ý cuối là một khoảng trống đã biết: chi phí sinh ý tưởng/kịch bản hiện không đo được bằng `runs.jsonl` (xem [limitations.md](limitations.md)). Muốn ước lượng tạm, so mức dùng trên trang tài khoản của nhà cung cấp trước/sau khi chạy.

Dữ liệu nằm ở `<dataDir>/runs.jsonl` (mặc định `trendmind/data/runs.jsonl`, hoặc `TRENDMIND_DATA_DIR`).

## Cách đo

Tổng token/chi phí theo loại job (cần Node 22; không in khoá nào; bỏ dòng `research-weekly` vì trùng với các dòng `research:*`):

```bash
source ~/.nvm/nvm.sh && nvm use 22
D=${TRENDMIND_DATA_DIR:-trendmind/data}
node -e '
const fs = require("fs");
const rows = fs.readFileSync(process.argv[1] + "/runs.jsonl", "utf8").split("\n").filter(Boolean).map(JSON.parse);
const by = {};
for (const r of rows) {
  const s = r.stats ?? {};
  if (r.job === "research-weekly") continue; // trùng với các dòng research:deep / research:verify của chính lần chạy đó
  if (s.inTokens == null && s.outTokens == null && s.costUsd == null) continue;
  const k = `${r.job} [${s.provider ?? "?"}]`;
  const a = (by[k] ??= { runs: 0, inTokens: 0, outTokens: 0, costUsd: 0, costKnown: false });
  a.runs++; a.inTokens += s.inTokens ?? 0; a.outTokens += s.outTokens ?? 0;
  if (s.costUsd != null) { a.costUsd += s.costUsd; a.costKnown = true; }
}
console.table(Object.entries(by).map(([job, { costKnown, ...a }]) => ({ job, ...a, costUsd: costKnown ? a.costUsd : null })));
' "$D"
```

Một lần chạy cụ thể (ví dụ `research-weekly` gần nhất):

```bash
jq -c 'select(.job=="research-weekly") | {startedAt, status, stats}' "$D/runs.jsonl" | tail -1
```

Cách làm khuyến nghị để có số đầu tiên: chạy một lần có kiểm soát trên thư mục dữ liệu tạm, rồi đọc `runs.jsonl`:

```bash
export TRENDMIND_DATA_DIR=/đường/dẫn/tạm/tm-cost TRENDMIND_KNOWLEDGE_DIR=/đường/dẫn/tạm/tm-kb
npm run tm -- seed --real
npm run tm -- research deep <topicId>      # in "Token: vào …, ra …, chi phí …" ở cuối
```

Với `claude-cli`, `chi phí` in ra là `?` (null) vì CLI không báo giá; dùng số token để tự quy đổi theo gói của bạn.

## Các núm giới hạn chi phí

- **Lịch mặc định đều tắt** (`schedules.<job>.enabled: false`). Không có gì tự gọi LLM cho tới khi bạn bật.
- `automation.researchMaxTopicsPerRun` (mặc định 5, tối đa 50): số chủ đề tối đa mỗi lần chạy `research-weekly` và `ideas`.
- `research-weekly` chỉ xử lý chủ đề **đã duyệt**, có tài liệu, và có tài liệu mới hơn lần nghiên cứu trước; mỗi chủ đề chạy `deep` (cộng `verify` nếu có ≥ 2 tài liệu).
- Mỗi workflow đưa tối đa **30** tài liệu mới nhất vào prompt (`MAX_DOCS`), tối đa 12 claim mỗi lần.
- `maxTokens` mỗi lần gọi: mặc định 4000 (research claims), 3000 (ý tưởng), 4000 (kịch bản), 2000 (gợi ý điểm); gặp output cắt cụt thì thử lại một lần với gấp đôi (tối đa 16000). Sai schema cũng thử lại một lần. Nghĩa là một lần `complete` có thể tốn tới 2 lượt gọi.
- Job `ideas` bỏ qua chủ đề đã có ý tưởng trong 7 ngày qua; ý tưởng và kịch bản chỉ sinh khi chủ đề đã có claim.
- Timeout mỗi lượt gọi 120 giây; thử lại có giới hạn (`schedules.<job>.maxRetries`, mặc định 3; chờ `automation.retryMinutes`).
- Chấm điểm (`score`, `refresh`) dùng luật khi provider là `offline`; chỉ gọi LLM để đề xuất bốn thành phần chủ quan khi có provider thật, và lỗi LLM thì lùi về luật.
- Muốn chi phí 0: đặt `llm.provider: "offline"` (hoặc `TRENDMIND_LLM_PROVIDER=offline`). Đổi lại phân tích sâu không có: offline chỉ rút claim theo luật, và workflow `forecast` không hỗ trợ.
