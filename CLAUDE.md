# CLAUDE.md

Repo gồm hai phần:
- **LumReels** (gốc repo: `engine/`, `generator/`, `server/`, `mcp/`, `templates/`): text + mẫu → video 9:16. Xem `README.md`, `docs/CHI-TIET.md`. Không sửa trừ khi task yêu cầu.
- **TRENDMIND** (`trendmind/`): nền tảng nghiên cứu xu hướng AI → kịch bản video ngắn. Thiết kế: `docs/superpowers/specs/2026-12-12-trendmind-design.md`.

## Môi trường
- Node ≥ 22 (`source ~/.nvm/nvm.sh && nvm use 22`). Máy mặc định là Node 20, sẽ lỗi.
- Lưu trữ: file (JSON ghi nguyên tử, JSONL chỉ thêm, Markdown). Không database. Chỉ truy cập qua `trendmind/src/storage/`.
- Test: `node --test "trendmind/test/**/*.test.mjs"`. Không đặt test trong `tests/` (bị `.gitignore`).
- CLI: `npm run tm -- <lệnh>` = `node trendmind/cli.mjs <lệnh>` (`help` liệt kê): `serve`, `seed [--real]`, `collect`, `source list|add|verify|sync`, `topic list|approve <id> --by <tên>`, `research`, `score`, `content ideas|script`, `export`, `metrics import`, `publications`, `run <job>`, `run-due`, `schedule list`.
- Biến môi trường cô lập (test/CLI thử): `TRENDMIND_DATA_DIR`, `TRENDMIND_KNOWLEDGE_DIR`, `TRENDMIND_CONFIG_PATH`, `TRENDMIND_PORT`, `TRENDMIND_LLM_PROVIDER`. Test/chạy thử luôn đặt thư mục tạm; không để sinh `trendmind/data/`, `trendmind/knowledge/reports/`, `trendmind.config.json`, `jobs/` trong repo.
- Tài liệu vận hành: `docs/trendmind/` (architecture, sources, cost, automation, limitations).
- ESM (`.mjs`), không TypeScript, không bước build. Thêm dependency chỉ khi thật cần, nói lý do.

## Kiến trúc TRENDMIND
Tách lớp: `collectors/`, `research/`, `scoring/`, `content/`, `storage/`, `llm/`, `server/`.
- `research/`, `scoring/`, `content/` chỉ phụ thuộc interface `LlmProvider`/`Collector`, không import SDK nhà cung cấp.
- Gọi LumReels (tạo job) chỉ ở `content/export-lumreels.mjs`. Ngoại lệ DUY NHẤT được import `generator/{claude,config}.mjs` (tìm lệnh `claude`, bảng giá/model): `llm/claude-cli.mjs`, `llm/index.mjs`, `llm/provider.mjs`, `llm/anthropic.mjs` (test `boundary.test.mjs` khoá tập này). SDK `@anthropic-ai/sdk` chỉ nạp động (`import()`) trong `llm/anthropic.mjs` và `llm/index.mjs`.
- Bản ghi có `schemaVersion`; đổi schema = hàm migrate dữ liệu có đánh số + test. Ràng buộc (claim cần evidence, trạng thái script) kiểm bằng zod lúc ghi.
- `scores.jsonl` chỉ thêm dòng (lịch sử); chỉnh tay ghi `adjustments.jsonl`. Ghi JSON phải nguyên tử (file tạm + rename).

## Chuẩn nghiên cứu (bắt buộc)
- Không bịa nguồn, thống kê, trích dẫn, số liệu adoption, market size.
- Mỗi claim: có evidence (URL, publisher, ngày đăng, ngày thu thập, trích dẫn là chuỗi con thật của nội dung đã thu thập) **hoặc** nhãn `inference`/`hypothesis`/`prediction`.
- Phân biệt: verified fact, company announcement, independent research, opinion, prediction.
- Ưu tiên nguồn gốc: tài liệu kỹ thuật, paper, blog chính thức, báo độc lập uy tín. Ghi rõ mâu thuẫn và độ bất định.
- B2A/agent economy là **hypothesis**, không viết như thị trường đã thành hình.
- Mọi phân tích dự báo có confidence; không khẳng định chắc chắn.

## Nội dung video
- Tiếng Việt trước, giữ thuật ngữ tiếng Anh quan trọng. Chính xác, dễ hiểu, không giật gân, không dự đoán thiếu căn cứ.
- Số liệu trong kịch bản phải map tới claim có evidence.
- **Không có tự đăng bài.** Kịch bản phải qua người duyệt (`approved`) mới được export.
- Export (`node trendmind/cli.mjs export <scriptId> --template <id> --duration <30|45|60> --by <tên> [--allow-demo]`, hoặc `POST /api/scripts/:id/export`) chỉ tạo MỘT job LumReels chế độ `manual` (không render, không đăng), chặn script demo / còn lỗi checkScript, chống trùng bằng `exports.jsonl` (reservation mồ côi -> `ExportInProgressOrOrphaned`).
- Performance: bài đăng do NGƯỜI đăng thủ công rồi ghi nhận (`POST /api/publications`, chỉ script `exported`; URL không bao giờ bị fetch). Chỉ số nhập tay (`POST /api/metrics`) hoặc CSV (`POST /api/metrics/import`, `node trendmind/cli.mjs metrics import <file.csv>`), lịch sử chỉ thêm, khoá chống trùng `(publicationId, platform, capturedAt)` (khác giá trị = `conflict`, không ghi đè). `GET /api/analytics` -> `analyze` + `recommend`: chỉ khuyến nghị yếu/vừa, `insufficient_data` khi số bài < `config.minSample` (mặc định 5), KHÔNG tự đổi trọng số chấm điểm.

## Thu thập dữ liệu
- Tôn trọng robots.txt, ToS API, rate limit (`Retry-After`, backoff). Không scrape nội dung riêng tư, không vượt hạn chế nền tảng.
- Reddit/Product Hunt tắt mặc định, chỉ bật khi có credential hợp lệ.
- Mọi lỗi nguồn ghi vào `source_health_log`; không nuốt lỗi im lặng.
- URL feed phải xác minh khi thêm vào catalog.

## Bảo mật & cấu hình
- Khoá API chỉ trong `.env` (gitignore) hoặc biến môi trường. Không log khoá. Không gửi dữ liệu cá nhân ra dịch vụ ngoài.
- Server chỉ bind `127.0.0.1`.
- Validate config bằng zod lúc khởi động.

## Quy trình
- Không tự commit/push/tạo PR. Nhánh làm việc: `feat/trendmind`.
- Không báo "xong/pass" khi chưa chạy test/build thật.
- Dữ liệu seed/demo phải gắn nhãn demo trong UI.
