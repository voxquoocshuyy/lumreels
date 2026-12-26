# TRENDMIND — Thiết kế (Phase 0)

Trạng thái: **DRAFT chờ duyệt**. Ngày: 2026-12-12. Nhánh: `feat/trendmind` (từ `main`).

## 1. Mục đích

Hệ thống chạy trên máy cá nhân, liên tục nghiên cứu 6 mảng (AI ecosystem, AI SEO/GEO, AI agents, AI wallet & agentic payments, agent economy, AI business), chấm điểm xu hướng, rồi biến chủ đề **đã được người duyệt** thành kịch bản video ngắn tiếng Việt cho Instagram Reels, Facebook Reels, YouTube Shorts. Kịch bản đã duyệt đẩy sang LumReels để dựng MP4. Số liệu hiệu quả nhập tay quay lại để cải thiện gợi ý.

Vì sao nằm trong lumreels: dùng chung stack (Node ESM, UI không framework, `.env`, Anthropic SDK, MCP/CLI/REST) và gọi thẳng `rewrite_script` / `create_video`.

## 2. Mục tiêu / không mục tiêu / điều tuyệt đối tránh

**Mục tiêu**
- MVP chạy được **không cần dịch vụ trả phí** (LLM là tuỳ chọn; có chế độ offline + dữ liệu seed).
- Mọi claim truy được về evidence (URL, publisher, ngày đăng, ngày thu thập, trích dẫn) hoặc được gắn nhãn inference/hypothesis/prediction.
- Module tách bạch: collectors, research workflows, scoring, content, storage, UI.

**Không mục tiêu (MVP)**
- Không tự đăng bài. Không đọc analytics riêng của nền tảng (chỉ nhập tay/CSV).
- Không scrape mạng xã hội trái phép, không vượt robots.txt/ToS.
- Không Docker, không server từ xa, không đa người dùng/đăng nhập.

**Anti-goal (thất bại dù chạy được)**
- Bịa nguồn, số liệu, market size, adoption.
- Trình bày B2A như đã thay thế B2B/B2C (luôn là **hypothesis** cho đến khi có evidence).
- Kịch bản giật gân hoặc dự đoán không có căn cứ.

## 3. Môi trường (đã kiểm tra 2026-12-12)

| Mục | Kết quả |
|---|---|
| Node | mặc định 20.18.2; **22.23.5 có sẵn qua nvm** → dùng `nvm use 22` (lumreels đã yêu cầu ≥22) |
| Lưu trữ | **File (JSON/JSONL/Markdown), không database** (quyết định 2026-12-12: một người dùng, quy mô nhỏ, diff được bằng git) |
| ffmpeg 9.0.1, Chrome | có (cho phần dựng video của lumreels) |
| Claude Code CLI | có (`~/.local/bin/claude`) → dùng được làm LLM provider không cần API key riêng |
| Ollama | đã cài, chưa chạy |
| Test runner | repo chưa có; dùng `node --test` (built-in) |
| Bẫy | `.gitignore` loại `tests/` → test đặt ở `trendmind/test/` |
| Credential | **không cần**: LLM chạy qua Claude Code CLI (`claude-cli`). Tuỳ chọn: GitHub token (tăng rate limit). Reddit/Product Hunt tắt mặc định |

## 4. Các hướng đã cân nhắc

| | Mô tả | Đánh đổi |
|---|---|---|
| **A (chọn)** | `trendmind/` trong lumreels; lưu bằng file Markdown/JSON/JSONL; không thêm dependency nặng | Ít phụ thuộc, khớp stack (lumreels cũng lưu `job.json`), cài 0 bước, đọc/diff được bằng git. Đổi lại: tự kiểm ràng buộc bằng code, ghi file nguyên tử, tự viết parser RSS nhỏ |
| B | Như A nhưng dùng SQLite + framework UI (Vite/React) | Truy vấn mạnh hơn, nhưng thêm DB/migrations/build, lệch phong cách repo; không cần ở quy mô này |
| C | Chỉ file Markdown/JSON, không DB | (đã gộp vào A) |

Chọn A. Mọi truy cập dữ liệu đi qua `storage/`, nên nếu sau này dữ liệu quá lớn có thể thay bằng SQLite mà không đụng các lớp khác.

## 5. Kiến trúc

```
trendmind/
  src/
    config/        nạp .env + trendmind.config.json, validate bằng zod
    storage/       store.mjs (đọc/ghi nguyên tử, khoá, JSONL append), schemas.mjs (zod), repos/*.mjs (index trong bộ nhớ)
    collectors/    base.mjs (interface), hackernews, arxiv, github, rss, manual, [reddit, producthunt: tắt mặc định]
    llm/           provider.mjs (interface), anthropic, claude-cli, ollama(sau), offline
    research/      workflows: discover, deep, verify, compare, tech, landscape, business, vietnam, forecast
    scoring/       engine.mjs, components.mjs, buckets.mjs
    content/       series.mjs, generate.mjs, approval.mjs, export-lumreels.mjs
    performance/   import.mjs (CSV/tay), analyze.mjs, recommend.mjs
    automation/    jobs.mjs (định nghĩa job), schedule.mjs
    server/        api.mjs, public/ (SPA vanilla JS, dark theme)
    util/          http (retry, backoff, rate limit, robots.txt), log, dates
  data/            sources.json, topics.json, scripts.json, publications.json (gitignore: dữ liệu chạy)
                   documents.jsonl, claims.jsonl, scores.jsonl, adjustments.jsonl, metrics.jsonl, runs.jsonl (append-only)
  knowledge/       <6 category>/<slug>.md + <slug>.json
  seed/            nguồn, chủ đề, điểm, ý tưởng mẫu để demo
  test/            node --test
  cli.mjs          trendmind <lệnh>
docs/trendmind/    architecture, sources, cost, automation, limitations
```

Quy tắc phụ thuộc: `research/`, `scoring/`, `content/` chỉ biết interface `LlmProvider` và `Collector`, không biết nhà cung cấp cụ thể. UI chỉ nói chuyện qua `server/api.mjs`. Gọi LumReels chỉ ở `content/export-lumreels.mjs`.

### Luồng dữ liệu

```
collectors → documents (dedupe theo URL chuẩn hoá + content hash)
          → classify (rule + LLM tuỳ chọn) → topics
          → research workflows → claims + evidence → knowledge/*.md|json
          → scoring (lịch sử điểm) → 3 nhóm: Trending Now / Emerging / Long-term
          → content ideas (4 series) → scripts [DRAFT]
          → NGƯỜI DUYỆT → approved → export sang LumReels → MP4 (người tự đăng)
          → nhập số liệu hiệu quả → analyze → gợi ý lần sau
```

## 6. Mô hình dữ liệu (tóm tắt)

- `sources` (id, type, name, url, domain, reliability_tier, enabled, last_ok_at, fail_count) + `source_health_log`.
- `documents` (id, source_id, url, canonical_url, title, publisher, author, published_at, updated_at, retrieved_at, content_hash, excerpt, kind). Unique trên `canonical_url`.
- `topics` (id, category, slug, title, status).
- `claims` (id, topic_id, text, **kind**: `verified_fact | company_announcement | independent_research | opinion | prediction | inference | hypothesis`, confidence, conflict_group).
- `claim_evidence` (claim_id, document_id, quote, locator). **Ràng buộc**: claim kind `verified_fact | company_announcement | independent_research | opinion` phải có ≥1 evidence (kiểm ở tầng ứng dụng + trigger SQL).
- `research_docs` (topic_id, path, version, last_updated) — bản Markdown/JSON trong `knowledge/`.
- `trend_scores` (topic_id, computed_at, 6 thành phần, total, bucket, confidence, rationale, config_version) **chỉ thêm, không sửa** = lịch sử; `score_adjustments` (topic_id, component, delta/giá trị, lý do, người chỉnh, thời điểm).
- `content_ideas`, `scripts` (angle, title, hook, script_30/45/60, voiceover, caption, cta, hashtags, platform_variants, citations, **status**: `draft → pending_approval → approved → exported`, approved_by/at).
- `publications` (script_id, platform, url, published_at) + `performance_snapshots` (views, reach, avg_watch_time, retention, completion_rate, likes, comments, shares, saves, followers_gained, captured_at, source: `manual|csv`).
- `job_runs` (job, started_at, status, stats_json, error).
- `settings`.

Lưu bằng file: bảng "đổi được" (sources, topics, scripts, publications) là JSON ghi nguyên tử (ghi file tạm rồi rename, khoá file cho cron + server); bảng "lịch sử" (documents, claims, điểm, chỉnh tay, số liệu hiệu quả, job_runs) là JSONL chỉ thêm. Mỗi bản ghi có `schemaVersion`; thay đổi schema = hàm migrate dữ liệu có đánh số + test. Repo layer nạp vào bộ nhớ lúc khởi động và dựng index (url chuẩn hoá, content hash, topic→claims). Ràng buộc (claim cần evidence, trạng thái script) kiểm bằng zod + code lúc ghi; ghi sai thì từ chối, không ghi nửa chừng.

Bảng dưới mô tả các thực thể; "bảng" = file tương ứng.

## 7. Collectors

Interface: `{ id, kind, init(cfg), fetch({since, signal}) → AsyncIterable<RawItem>, health() }`. `RawItem` có url, title, publisher, publishedAt, updatedAt, excerpt, raw, rateLimitInfo.

- Dùng chung `util/http`: timeout, retry có backoff + jitter, tôn trọng `Retry-After`/429, cache điều kiện (ETag), kiểm robots.txt cho nguồn HTML, User-Agent chung (không chứa thông tin cá nhân).
- MVP bật: Hacker News (Firebase API), arXiv (Atom API), GitHub REST (search/trending theo ngôn ngữ; token tuỳ chọn), RSS/Atom (blog chính thức, Google Search Central nếu có feed), manual (dán URL/ghi chú).
- Reddit, Product Hunt: **tắt mặc định**; chỉ bật khi có credential và điều khoản cho phép. GitHub "Trending" không có API chính thức: dùng GitHub API (số sao tăng theo thời gian) thay vì scrape trang trending.
- Độ tin cậy nguồn: tier 1 (tài liệu/blog chính thức, paper), tier 2 (báo/độc lập uy tín), tier 3 (cộng đồng/ý kiến), cộng điều chỉnh theo lịch sử lỗi/sai lệch. Người dùng sửa được.
- URL cụ thể của từng feed sẽ được **xác minh khi triển khai** (không ghi từ trí nhớ vào catalog).

## 8. Research engine

Mọi workflow nhận một topic + tập documents, trả JSON theo schema (zod). Quy tắc cứng:
1. Output của LLM không được lưu nếu claim không có evidence hợp lệ **và** không gắn nhãn inference/hypothesis/prediction.
2. Evidence phải trỏ tới document có thật trong `documents.jsonl`; trích dẫn (`quote`) phải là chuỗi con của nội dung đã thu thập (kiểm bằng code, không tin LLM).
3. Phát hiện mâu thuẫn giữa nguồn → ghi `conflict_group` + hiển thị cả hai.

Workflows: topic discovery, deep research, source verification, cross-source comparison, technology analysis, competitive landscape, business opportunity, Vietnam market, trend forecasting (luôn kèm confidence, không khẳng định chắc chắn).

Tài liệu nghiên cứu theo đúng 17 mục bạn yêu cầu (Research question … Last updated), sinh từ template + dữ liệu trong `data/`.

**LLM providers** (chọn bằng config, mặc định `claude-cli`, tự lùi về `offline` nếu không có `claude`):
- `anthropic` (cần `ANTHROPIC_API_KEY`; dùng SDK có sẵn; model theo `PRICES` trong `generator/config.mjs`),
- `claude-cli` (Claude Code headless như lumreels, không cần key riêng),
- `ollama` (sau MVP, chỉ khi Ollama chạy),
- `offline` (trích xuất theo luật + template; đủ chạy demo, không sinh phân tích sâu).

## 9. Scoring

`TrendScore = 0.25·Momentum + 0.20·GrowthPotential + 0.20·BusinessRelevance + 0.15·ViralPotential + 0.10·Differentiation + 0.10·Credibility`, trọng số nằm trong config (có version, tổng = 1, validate).

- Momentum, Credibility: tính từ dữ liệu (số nguồn độc lập, tốc độ tăng điểm/sao/bài, tier nguồn).
- Growth, Business, Viral, Differentiation: đề xuất bằng LLM hoặc luật **kèm rationale + evidence**, hoặc nhập tay.
- Mỗi điểm có `confidence` (thấp/vừa/cao) suy từ số lượng + độ đa dạng evidence; hiển thị rationale, không hứa dự đoán.
- Bucket: **Trending Now** (momentum cao, tuổi chủ đề ngắn), **Emerging** (momentum vừa + growth cao), **Long-term** (growth + business cao, momentum thấp). Ngưỡng ở config.
- Chỉnh tay → ghi `score_adjustments`, không ghi đè lịch sử.

## 10. Content, hiệu quả, dashboard, automation

**Content**: 4 series (AI Radar, AI Business Shift, Agent Economy, Build With AI). Mỗi topic đã duyệt → 3–5 góc; mỗi góc đủ trường như yêu cầu (hook 3 giây, kịch bản 30/45/60s, voice-over, caption, CTA, hashtag, biến thể 3 nền tảng, citations). Tiếng Việt trước, giữ thuật ngữ tiếng Anh. Kiểm tự động: mọi số liệu/mệnh đề thực tế trong kịch bản phải map tới claim đã có evidence, cấm từ ngữ giật gân theo danh sách cấu hình. **Cổng duyệt người**: không có trạng thái `approved` thì không export.

**Export**: script đã duyệt → `rewrite_script`/`create_video` của LumReels (qua `generator/*` trong repo). Không bao giờ gọi API nền tảng đăng bài.

**Hiệu quả**: nhập tay hoặc CSV cho YouTube Shorts / Facebook Reels / Instagram Reels; trường theo danh sách bạn nêu; thiếu số liệu thì để trống (không suy diễn). Phân tích: topic/hook/góc/độ dài/khác biệt nền tảng; có cảnh báo khi mẫu quá nhỏ.

**Dashboard** (SPA vanilla, dark, bind 127.0.0.1, cổng riêng 4500): 11 màn đã liệt kê. Mọi con số/claim bấm được tới evidence. Dựng dần theo từng milestone (không để cuối).

**Automation**: `node trendmind/cli.mjs run <job>` với job `collect-daily`, `report-daily`, `research-weekly`, `ideas`, `refresh`, `performance-report`. Lịch trong config; chạy bằng cron/launchd (hướng dẫn kèm) hoặc scheduler trong server (tắt mặc định). Auto-publish: không tồn tại trong code MVP.

## 11. Cấu hình, bảo mật, ghi log

- `.env` (đã bị gitignore) cho khoá; `trendmind.config.json` cho phần không bí mật; validate khi khởi động, báo lỗi rõ.
- Không log khoá. Retry/backoff có giới hạn; lỗi thu thập ghi vào `source_health_log`, không nuốt im lặng.
- Dữ liệu cá nhân của người dùng không đưa vào request ra ngoài.

## 12. Milestones (sẽ chi tiết hoá trong plan)

1. **M1 Nền tảng**: config, storage bằng file + schema zod, repo layer, KB template, seed, CLI khung, dashboard read-only (Overview, Library, Topic detail, Sources).
2. **M2 Collectors**: http util, HN, arXiv, GitHub, RSS, manual; dedupe; health; màn Source Management.
3. **M3 LLM + research**: provider interface (offline + claude-cli + anthropic), validator evidence, workflows, màn Deep Research Workspace.
4. **M4 Scoring**: engine, lịch sử, chỉnh tay, Trend Radar.
5. **M5 Content**: ideas → scripts, cổng duyệt, export LumReels, Content Studio + Script Editor.
6. **M6 Performance**: nhập CSV/tay, phân tích, Published + Analytics.
7. **M7 Automation + Settings + tài liệu**: jobs, lịch, cost doc, limitations, roadmap.

Mỗi milestone: test cho logic lõi (dedupe, ràng buộc evidence, công thức điểm, cổng duyệt, parse CSV) chạy bằng `node --test`; build/chạy thật trước khi báo xong.

## 13. Báo cáo/kịch bản mẫu

Báo cáo mẫu sẽ dựa trên **nghiên cứu web thật** với nguồn xác minh được (không viết từ trí nhớ). Mục nào không xác minh được ghi "chưa xác minh". Kịch bản mẫu dùng các báo cáo đó. Seed demo cho UI nằm ở `seed/` và được **gắn nhãn demo** rõ trong UI.

## 14. Chi phí ước tính MVP (sẽ chốt ở M7; con số ước tính, chưa đo)

- Hạ tầng: 0 (chạy máy cá nhân, không server, không Docker).
- Thu thập: 0 (API công khai; GitHub token tuỳ chọn miễn phí).
- LLM: `offline` = 0. Dùng `claude-cli` = tính vào gói Claude Code hiện có. Dùng API: giá lấy từ bảng `PRICES` trong `generator/config.mjs` (Haiku 0,10/0,50; Sonnet 2/10 USD/triệu token). Ước lượng thô: phân loại ~100 bài/ngày bằng Haiku ≈ vài cent/ngày; deep research 6 chủ đề/tuần bằng Sonnet ≈ vài USD/tuần. Sẽ đo thực tế trước khi ghi số chính thức.
- Dựng video: dùng LumReels (chi phí theo model viết cảnh, xem `docs/CHI-TIET.md`).

## 15. Rủi ro & câu hỏi mở

- Lưu bằng file: ghi đồng thời (cron + server) và toàn vẹn tham chiếu phải tự đảm bảo → ghi nguyên tử + khoá + kiểm tra tham chiếu khi ghi/khởi động; dữ liệu rất lớn thì đổi `storage/` sang SQLite.
- Chất lượng phân tích ở chế độ `offline` thấp; phân tích sâu cần LLM.
- Credential: không cần cho MVP (LLM chạy qua Claude Code CLI). Tuỳ chọn: GitHub token. Reddit/Product Hunt chỉ khi bạn tự có.
- Feed chính thức (Google Search Central, blog các hãng AI, tài liệu giao thức thanh toán) cần xác minh URL khi triển khai.
- Cách nhập số liệu hiệu quả: CSV hay tay hay cả hai? (mặc định: cả hai, CSV là định dạng của riêng TRENDMIND, không giả định định dạng export của nền tảng).
- Không đo được: "viral potential" chỉ là heuristic cho đến khi có đủ dữ liệu hiệu quả thật.

## 16. Việc để người triển khai quyết (lựa chọn của tôi, có thể đổi)

- Thư viện parse XML: tự viết bộ tách RSS/Atom tối thiểu (tránh thêm dependency); đổi sang thư viện nếu gặp feed lỗi định dạng.
- Cổng UI 4500; lịch mặc định: collect hằng ngày 06:00, report 07:00, deep research thứ Hai.
- Ngôn ngữ tài liệu: tiếng Việt, giữ thuật ngữ tiếng Anh.
