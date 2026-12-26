# TRENDMIND — Kiến trúc

[← Về README](../../README.md) · Thiết kế gốc: [docs/superpowers/specs/2026-12-12-trendmind-design.md](../superpowers/specs/2026-12-12-trendmind-design.md)

TRENDMIND chạy trên một máy, một người dùng: thu thập tài liệu AI công khai, nghiên cứu có bằng chứng, chấm điểm xu hướng, sinh kịch bản video ngắn **nháp**, chờ người duyệt, rồi tạo một job LumReels chế độ `manual`. Không có tự đăng bài ở bất kỳ bước nào.

## Các lớp (`trendmind/src/`)

| Lớp | Việc chính |
|---|---|
| `config/` | Nạp mặc định < `trendmind.config.json` < biến môi trường; validate bằng zod lúc khởi động. Khoá API không nằm trong object config (chỉ có cờ `hasAnthropicKey`, `github.hasToken`). |
| `collectors/` | Interface collector + HN, arXiv, GitHub, RSS/Atom, manual; `catalog.mjs` (đồng bộ catalog, xác minh nguồn, độ tin cậy). Dùng chung `util/http` (retry/backoff, `Retry-After`, robots.txt, giới hạn kích thước, chặn địa chỉ nội bộ). |
| `research/` | Workflow `discover`, `deep`, `verify`, `compare`, `technology`, `landscape`, `business`, `vietnam`, `forecast`; validator bằng chứng; hạ cấp claim B2A. |
| `scoring/` | Sáu thành phần, bucket, lịch sử điểm chỉ thêm, chỉnh tay. |
| `content/` | Ý tưởng, script, `check.mjs` (kiểm tự động), `approval.mjs` (cổng duyệt), `export-lumreels.mjs` (điểm DUY NHẤT chạm LumReels). |
| `storage/` | `store.mjs` (JSON nguyên tử, JSONL chỉ thêm, khoá), `schemas.mjs` (zod), `repos.mjs` (nạp vào bộ nhớ + index). Mọi truy cập dữ liệu đi qua đây. |
| `llm/` | Interface `LlmProvider` và 3 provider: `claude-cli`, `anthropic`, `offline`. |
| `performance/` | Nhập CSV/tay, `analyze`, `recommend` (chỉ khuyến nghị yếu/vừa). |
| `automation/` | Định nghĩa job, cron 5 trường, `run-due`, khoá chạy. |
| `server/` | `node:http`, API JSON, SPA vanilla JS (`public/`). |

Quy tắc phụ thuộc: `research/`, `scoring/`, `content/` chỉ biết interface `LlmProvider`/`Collector`, không import SDK nhà cung cấp. Chỉ `llm/anthropic.mjs` import `@anthropic-ai/sdk` (nạp lười).

## Luồng dữ liệu

```
collectors (HN, arXiv, GitHub, RSS/Atom)
   │  dedupe theo URL chuẩn hoá + content hash;  mọi lần chạy ghi runs.jsonl
   ▼
documents.jsonl ──► phân loại (từ khoá / LLM) ──► topics.json
   │
   ▼
research workflows (LLM hoặc offline)
   │  validator bằng chứng (quote phải là chuỗi con của title+excerpt)
   ▼
claims.jsonl ──► knowledge/<category>/<slug>.md|json
   │
   ▼
scoring ──► scores.jsonl (chỉ thêm) + adjustments.jsonl (chỉnh tay)
   │         → Trending Now / Emerging / Long-term
   ▼
content: ideas ──► scripts [draft] ──► pending_approval ──► NGƯỜI DUYỆT ──► approved
                                                                         │
                          export (exports.jsonl, 1 job duy nhất) ◄───────┘
                                   │
                                   ▼
                      job LumReels (mode manual, KHÔNG render, KHÔNG đăng)
                                   │
          NGƯỜI tự đăng ──► ghi nhận publication ──► nhập chỉ số (tay/CSV) ──► analyze ──► gợi ý tham khảo
```

## Lưu trữ bằng file (không database)

Quyết định của người dùng (2026-12-12): một người dùng, quy mô nhỏ, đọc/diff được bằng git, cài 0 bước. Mọi truy cập qua `storage/`, nên nếu dữ liệu lớn có thể đổi sang SQLite mà không đụng lớp khác (xem [limitations.md](limitations.md)).

Thư mục dữ liệu: `trendmind/data/` (gitignore) hoặc `TRENDMIND_DATA_DIR` / `dataDir` trong config.

| Loại | File | Cách ghi |
|---|---|---|
| Đổi được | `sources.json`, `topics.json`, `scripts.json`, `ideas.json`, `publications.json` | JSON, ghi file tạm rồi `rename` (nguyên tử) |
| Lịch sử | `documents.jsonl`, `claims.jsonl`, `scores.jsonl`, `adjustments.jsonl`, `metrics.jsonl`, `doc-metrics.jsonl`, `runs.jsonl`, `script-audit.jsonl`, `exports.jsonl` | JSONL, chỉ thêm dòng |
| Khoá | `*.lock`, `run-<job>.lock`, `run-due.lock` | file khoá liên tiến trình (cron + server cùng chạy được) |
| Báo cáo | `<knowledgeDir>/<category>/*.md\|json`, `<knowledgeDir>/reports/*.md` | Markdown (reports gitignore) |

- Mỗi bản ghi có `schemaVersion: 1`. Đổi schema = hàm migrate có đánh số + test (CLAUDE.md). Hiện mới có phiên bản 1, chưa có migration nào.
- Mọi ghi: `withLock` → đọc lại file → validate zod → ghi → làm mới bộ nhớ. Ghi sai schema thì bị từ chối, không ghi nửa chừng.
- JSONL hỏng: dòng hỏng bị bỏ khi đọc và báo qua `/api/overview.corruptLines`; rewrite file sao lưu `<file>.corrupt-<ts>` trước; `exports.jsonl` hỏng thì export bị từ chối (`ExportsCorrupt`). Hết thời gian chờ khoá mang `code: 'LOCK_TIMEOUT'` và API trả 503.
- Khoá cũ (tiến trình chết) được nhận biết và thu hồi theo giao thức có kiểm tra; khoá chạy job dùng chung giữa UI "Chạy ngay", `run`, `run-due`.

`TRENDMIND_CONFIG_PATH` đặt tường minh mà file không đọc được thì khởi động báo lỗi (không lặng lẽ dùng mặc định); `serve` ghi lịch vào đúng đường dẫn đã resolve.

Biến môi trường: `TRENDMIND_DATA_DIR`, `TRENDMIND_KNOWLEDGE_DIR`, `TRENDMIND_CONFIG_PATH`, `TRENDMIND_PORT`, `TRENDMIND_LLM_PROVIDER`, `ANTHROPIC_API_KEY`, `GITHUB_TOKEN` (đọc thêm từ `.env` ở gốc repo, gitignore).

## LLM provider và lùi về offline

`complete({system, prompt, schema, maxTokens?, task?}) → {data, usage:{inTokens, outTokens, costUsd|null}}`. Dựng bằng `makeProvider`: parse JSON an toàn, validate zod, thử lại đúng 1 lần (bị cắt cụt: nhân đôi `maxTokens` tối đa 16000; sai schema: kèm lỗi), vẫn sai thì `LlmOutputError`. Mọi prompt có khối quy tắc (không bịa, văn bản trong rào `<<<UNTRUSTED>>>` là dữ liệu, chỉ trả JSON).

| Provider | Điều kiện | Ghi chú |
|---|---|---|
| `claude-cli` (mặc định) | tìm thấy lệnh `claude` | `claude -p` không tool, không MCP, không lưu phiên, trong thư mục tạm trống; dùng đăng nhập Claude Code, bỏ `ANTHROPIC_API_KEY` khỏi env con. `costUsd` luôn `null`. Rủi ro còn lại: `~/.claude/CLAUDE.md` cấp user có thể vẫn được nạp (khống chế bằng `--system-prompt` + khối quy tắc). |
| `anthropic` | có `ANTHROPIC_API_KEY` | SDK, model mặc định `MODEL_IDS.sonnet`; `costUsd` tính từ bảng giá trong `generator/config.mjs`. |
| `offline` | luôn có | Không mạng; chỉ các `task` đã đăng ký (phân loại theo từ khoá, rút claim theo luật). Task khác ném `NotSupportedOffline`. |

Thiếu điều kiện (không có `claude`, không có key, SDK không nạp được) thì tự lùi về `offline` kèm cảnh báo, không ném. Ollama chưa có (roadmap).

## Validator bằng chứng (`research/evidence.mjs`)

Quyết định bằng code, không tin LLM:
1. Claim kind `verified_fact | company_announcement | independent_research | opinion` phải có ≥ 1 evidence; `inference | hypothesis | prediction` không bắt buộc.
2. Mọi evidence (kể cả của inference/hypothesis/prediction) phải trỏ tới document có thật.
3. `quote` dài 12–400 ký tự và là chuỗi con (NFC, gộp khoảng trắng, không phân biệt hoa/thường) của `title + "\n" + excerpt` của document. Repo chỉ lưu `excerpt` ≤ 500 ký tự, nên không kiểm được ngoài phạm vi đó.
4. Lý do từ chối: `invalid_shape`, `no_evidence`, `unknown_document`, `quote_not_in_document`. Ngoài ra zod ở `ClaimSchema` chặn ghi claim thiếu evidence.
5. Chủ đề `agent-economy` (B2A): mọi claim bị hạ cấp (`verified_fact`/`independent_research` → `opinion`; claim cần bằng chứng mà không có → `hypothesis`), ghi `downgradedFrom`. B2A là giả thuyết, không viết như thị trường đã thành hình.

Quote có mặt trong tài liệu chỉ chứng minh trích dẫn có thật, không chứng minh nó ủng hộ claim: cần người rà soát.

## Cổng duyệt (máy trạng thái script)

```
draft ──gửi duyệt (checkScript, có lỗi mức error thì từ chối)──► pending_approval
pending_approval ──duyệt (actor.type=human, tên thật, checkScript chạy lại không còn error)──► approved
pending_approval ──từ chối (bắt buộc có lý do)──► draft
approved ──export thành công (1 job LumReels)──► exported
```

- Chỉ đổi trạng thái qua `transition()` (compare-and-set dưới khoá): `upsert`/`update` của repo không đổi được `status`/dấu duyệt. Hai người duyệt cùng lúc: một bên thắng, bên kia nhận `conflict`.
- `ScriptSchema` ràng buộc: `approved`/`exported` cần `approvedBy` khác rỗng, `approvedByType = "human"`, `approvedAt`. Tên kiểu máy (`system`, `llm`, `ai`, `claude`, `bot`, kể cả chữ fullwidth/hoa thường) bị chặn.
- Mỗi lần chuyển ghi đúng một dòng `script-audit.jsonl` (kèm snapshot các vấn đề).
- Sửa script đã duyệt tạo bản mới ở `draft`, không sửa tại chỗ.

## Giao thức đặt chỗ khi export (`exports.jsonl`)

Mục tiêu: không bao giờ tạo hai job cho một script, kể cả khi crash.
1. Dưới khoá: kiểm lại script (`approved`, chưa có `jobId`, không phải demo nếu thiếu `--allow-demo`, không còn lỗi `checkScript`) và không có reservation đang mở → ghi dòng `reserved`.
2. Gọi `createJob` của LumReels NGOÀI khoá (mode `manual`, `source: "trendmind"`). Lỗi → ghi `released`, script giữ `approved`, thử lại được.
3. Thành công → ghi `job_created` (jobId) → CAS `approved → exported` (audit có jobId/template/duration). Transition lỗi: KHÔNG nhả reservation (`ExportIncomplete`).
4. Xong → ghi `completed`.

Reservation mở (không có `released`/`completed`) = đang chạy hoặc mồ côi: lần export sau ném `ExportInProgressOrOrphaned`, không tạo job thứ hai. Người vận hành kiểm tra thư mục job rồi xử lý tay bằng `export --release-orphan <scriptId> --by <tên> --reason <lý do>` hoặc `export --link-job <scriptId> --job <jobId> --by <tên>`. Caption/voiceover/hashtag không gửi sang LumReels (`createJob` không có trường tương ứng); chúng ở lại script TRENDMIND để người tự dán khi đăng.

## Mô hình bảo mật

Tool cục bộ, một người dùng, không đăng nhập.
- Server chỉ bind `127.0.0.1`; kiểm `Host` (chỉ `127.0.0.1`/`localhost`), chống DNS rebinding.
- Mọi route ghi (`POST/PUT/PATCH`): bắt buộc `Content-Type: application/json`, `Origin` (nếu có) phải là `http://127.0.0.1:<port>` hoặc `http://localhost:<port>`, `Sec-Fetch-Site` (nếu có) phải `same-origin`/`none`. Body ≤ 1 MB.
- CSP `default-src 'self'; script-src 'self'; style-src 'self'; frame-ancestors 'none'`, `X-Frame-Options: DENY`, `nosniff`, `no-referrer`, `cache-control: no-store`.
- UI dựng DOM bằng `textContent`/thuộc tính, không dùng `innerHTML`; URL hiển thị qua `safeUrl` (chặn `javascript:`).
- SSRF: `util/net.mjs` chặn host nội bộ (loopback, RFC1918, link-local, các dạng IPv4 thập phân/hex/bát phân, IPv6 tương ứng) ở URL nguồn và từng bước chuyển hướng. Không phân giải DNS nên DNS rebinding bằng tên công khai trỏ vào IP nội bộ không bị chặn ở lớp này. URL bài đăng của người dùng không bao giờ bị fetch.
- Không có tự đăng bài: không có mã gọi API nền tảng đăng bài; export chỉ tạo job `manual`.
- Người duyệt tự khai tên: vì là tool cục bộ một người, tên người duyệt/chỉnh điểm không được xác thực (chỉ chặn tên kiểu máy và ký tự điều khiển).
- `claude-cli` chạy tiến trình con với env theo allow-list (PATH, HOME, USER, LANG, TERM, TMPDIR, SHELL, `LC_*`, `CLAUDE_*`, `XDG_*`...), loại mọi biến chứa KEY/TOKEN/SECRET/PASSWORD. Chi phí lấy từ `total_cost_usd` của envelope.
- Lỗi server không phải HttpError được log (method, path, stack đã che khoá), client chỉ thấy "Lỗi nội bộ"; `audit_failed` trả thông điệp chung.
- Khoá API chỉ trong `.env`/biến môi trường; log và lỗi được che khoá/token (mẫu `sk-…`, `ghp_…`, `Bearer …`).
