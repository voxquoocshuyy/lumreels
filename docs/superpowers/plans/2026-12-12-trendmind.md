# TRENDMIND Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Xây TRENDMIND trong lumreels: thu thập nguồn → nghiên cứu có evidence → chấm điểm xu hướng → kịch bản video tiếng Việt qua cổng duyệt người → export sang LumReels → nhập số liệu hiệu quả → dashboard dark.

**Architecture:** Module `trendmind/` độc lập các lớp `collectors / research / scoring / content / performance / storage / llm / server`. Lưu bằng file (JSON ghi nguyên tử, JSONL chỉ thêm, Markdown), không database. LLM qua interface `LlmProvider` (mặc định `claude-cli`, lùi về `offline`).

**Tech Stack:** Node ≥22 ESM `.mjs`, `zod` (đã có), `@anthropic-ai/sdk` (đã có, tuỳ chọn), `node:test`, `fetch` built-in, SPA vanilla JS. Không thêm dependency.

**Spec:** `docs/superpowers/specs/2026-12-12-trendmind-design.md`

## Global Constraints

- Chạy bằng Node 22: `source ~/.nvm/nvm.sh && nvm use 22`. Máy mặc định Node 20 sẽ lỗi.
- Test: `node --test "trendmind/test/**/*.test.mjs"` (một file: `node --test trendmind/test/<file>.test.mjs`). Test KHÔNG đặt trong `tests/` (bị `.gitignore`).
- Không database, không dependency mới, không TypeScript, không bước build.
- Không tự commit/push/PR (CLAUDE.md của người dùng). Plan không có bước commit; để người dùng quyết.
- Không bịa nguồn/số liệu. Test dùng fixture tự tạo, ghi rõ là fixture; không gọi mạng trong test.
- Claim kind `verified_fact | company_announcement | independent_research | opinion` bắt buộc ≥1 evidence; `inference | hypothesis | prediction` thì không.
- Trọng số điểm: Momentum 0.25, GrowthPotential 0.20, BusinessRelevance 0.20, ViralPotential 0.15, Differentiation 0.10, Credibility 0.10; mỗi thành phần 0–100; tổng trọng số = 1.
- Kịch bản chỉ export khi `status === "approved"`. Không có mã đăng bài lên nền tảng.
- Server bind `127.0.0.1`, cổng mặc định 4500. Khoá chỉ từ `.env`/môi trường, không log khoá.
- Mỗi bản ghi lưu có `schemaVersion: 1`.
- Sáu category: `ai-ecosystem, ai-seo-geo, ai-agents, ai-wallet, agent-economy, ai-business`.
- Bốn series: `AI Radar, AI Business Shift, Agent Economy, Build With AI`.
- Phụ thuộc: `research/ scoring/ content/` chỉ import interface `LlmProvider`/`Collector`, không import SDK; chỉ `content/export-lumreels.mjs` được gọi LumReels.
- Review code vừa viết và chạy test bằng subagent: luôn `model: "sonnet"`; không dùng `opus`.

## Review Focus

1. Feed/API thiếu hoặc sai ngày đăng → lưu `publishedAt: null`, không tự điền ngày thu thập thay thế. Test ở Task 5.
2. Cùng một bài qua URL khác nhau (`utm_*`, `#fragment`, `www.`, `http` vs `https`, dấu `/` cuối) phải dedupe thành một. Test ở Task 1 và Task 5.
3. LLM trả quote không phải chuỗi con của nội dung đã thu thập, hoặc `documentId` không tồn tại → claim bị từ chối, không ghi. Test ở Task 9.
4. Cron và server ghi cùng một file JSON đồng thời không làm hỏng/mất dữ liệu. Test ở Task 2.
5. CSV hiệu quả: BOM, dấu phẩy trong chuỗi có ngoặc kép, chữ có dấu tiếng Việt, ô trống phải thành `null` (không phải 0), dòng sai bị báo lỗi theo số dòng. Test ở Task 13.
6. Không có `claude` CLI / provider lỗi → tự lùi `offline`, ghi cảnh báo, không treo. Test ở Task 8.
7. Trọng số cấu hình không tổng bằng 1, hoặc điểm ngoài 0–100 → từ chối lúc khởi động. Test ở Task 1 và Task 10.

## File Structure

```
trendmind/
  cli.mjs
  src/config/index.mjs            nạp + validate cấu hình
  src/util/{log,url,dates}.mjs
  src/storage/{store,schemas,repos}.mjs
  src/kb/{categories,render,kb}.mjs        tài liệu nghiên cứu 17 mục
  src/util/http.mjs
  src/collectors/{base,feed,manual,hackernews,arxiv,github,catalog}.mjs
  src/llm/{provider,offline,claude-cli,anthropic,index}.mjs
  src/research/{evidence,workflows,index}.mjs
  src/scoring/{engine,buckets}.mjs
  src/content/{series,generate,check,approval,export-lumreels}.mjs
  src/performance/{csv,analyze,recommend}.mjs
  src/server/{api,server}.mjs ; src/server/public/{index.html,app.js,style.css}
  src/automation/{jobs,schedule}.mjs
  sources/catalog.json
  seed/*.json  knowledge/<category>/  data/ (gitignore)
  test/**/*.test.mjs, test/fixtures/
docs/trendmind/{architecture,sources,cost,automation,limitations}.md
```

---

### Task 1: Config, util, scaffolding

**Files:**
- Create: `trendmind/src/config/index.mjs`, `trendmind/src/util/{log,url,dates}.mjs`, `trendmind/cli.mjs` (khung, chỉ `help`), `trendmind.config.example.json`
- Modify: `.gitignore` (thêm `trendmind/data/`, `trendmind.config.json`), `package.json` (thêm script `"tm": "node trendmind/cli.mjs"`, `"tm:test": "node --test \"trendmind/test/**/*.test.mjs\""`)
- Test: `trendmind/test/util.test.mjs`, `trendmind/test/config.test.mjs`

**Interfaces:**
- Produces: `loadConfig(env?, filePath?) → Config` với `{dataDir, knowledgeDir, port, llm:{provider:'claude-cli'|'anthropic'|'offline', model?}, scoring:{version, weights:{momentum,growth,business,viral,differentiation,credibility}, buckets:{...}}, schedules:{[job]:string}, github:{token?}}`; `canonicalUrl(u: string): string`; `contentHash(text: string): string` (sha256 hex); `parseDate(v: unknown): string | null` (ISO 8601 UTC); `log(level, msg, meta?)` (không in giá trị khoá).

- [ ] **Step 1: Viết test.** `canonicalUrl("HTTP://www.Example.com/a/?utm_source=x&b=2#frag")` bằng `canonicalUrl("https://example.com/a?b=2")`; bỏ mọi `utm_*`/`fbclid`/`gclid`, sắp xếp query, bỏ `#`, bỏ `/` cuối, bỏ `www.`, ép `https`. `parseDate("not a date")` → `null`; `parseDate("2026-11-30T10:00:00+07:00")` → `"2026-11-30T03:00:00.000Z"`. `loadConfig({})` ra mặc định (`provider:'claude-cli'`, `port:4500`); trọng số tổng ≠ 1 → throw lỗi có tên khoá; `ANTHROPIC_API_KEY` không xuất hiện trong output của `JSON.stringify(loadConfig(...))` và log.
- [ ] **Step 2: Chạy, thấy FAIL** (`node --test trendmind/test/util.test.mjs trendmind/test/config.test.mjs`).
- [ ] **Step 3: Implement** theo Interfaces. Validate cấu hình bằng zod; nạp `.env` theo cùng cách `generator/config.mjs` (không ghi đè biến đã có).
- [ ] **Step 4: Chạy, thấy PASS.** Chạy `node trendmind/cli.mjs help` in danh sách lệnh.

### Task 2: Storage file-based + schemas + repos

**Files:**
- Create: `trendmind/src/storage/{store,schemas,repos}.mjs`
- Test: `trendmind/test/storage.test.mjs`

**Interfaces:**
- Consumes: `contentHash`, `canonicalUrl` (Task 1).
- Produces:
  - `store.mjs`: `readJson(file, fallback)`, `writeJsonAtomic(file, data): Promise<void>` (ghi `.tmp` rồi `rename`), `withLock(file, fn): Promise<T>` (khoá bằng file `.lock`, tự bỏ khoá chết quá 30 giây), `appendJsonl(file, rec): Promise<void>`, `readJsonl(file): object[]` (bỏ qua dòng cuối dang dở, đếm dòng hỏng).
  - `schemas.mjs` (zod): `CATEGORIES`, `CLAIM_KINDS`, `EVIDENCE_REQUIRED_KINDS`, `SourceSchema, DocumentSchema, TopicSchema, ClaimSchema, ScoreSchema, AdjustmentSchema, ScriptSchema, PublicationSchema, MetricSchema, JobRunSchema`. `ClaimSchema` có `kind`, `evidence: {documentId, quote, locator?}[]`, `confidence: 'low'|'medium'|'high'`, `conflictGroup?`; `superRefine` bắt buộc ≥1 evidence khi `kind ∈ EVIDENCE_REQUIRED_KINDS`. `ScriptSchema.status ∈ draft|pending_approval|approved|exported`. `MetricSchema` mọi số liệu `number | null`.
  - `repos.mjs`: `createRepos(dataDir): Promise<Repos>` với `repos.sources.{list,get,upsert}`, `repos.documents.{add(doc)→{added, id}, get, list, findByUrl}` (dedupe theo `canonicalUrl` và `contentHash`), `repos.topics.{list,get,upsert}`, `repos.claims.{add(claim), byTopic}` (từ chối nếu `documentId` không tồn tại), `repos.scores.{append, history(topicId)}`, `repos.adjustments.{append, byTopic}`, `repos.scripts.{list,get,upsert}`, `repos.publications.*`, `repos.metrics.{append, list}`, `repos.runs.{append, last(job)}`.

- [ ] **Step 1: Viết test.** (a) `writeJsonAtomic` không để lại file `.tmp`; (b) 20 lần `withLock(f, read→+1→write)` chạy song song bằng `Promise.all` cho kết quả đúng 20 (Review Focus 4); (c) hai tiến trình con `node` cùng ghi 50 dòng JSONL vào một file → đúng 100 dòng JSON hợp lệ; (d) `readJsonl` bỏ dòng cuối bị cắt; (e) `documents.add` hai URL `…?utm_source=a` và gốc → `added:false` lần hai; (f) `claims.add` kind `verified_fact` không evidence → throw; kind `hypothesis` không evidence → ok; `documentId` lạ → throw; (g) `scores.history` trả theo thứ tự thêm, không có API sửa/xoá; (h) `ScriptSchema` từ chối `status` ngoài danh sách.
- [ ] **Step 2: Chạy, thấy FAIL.**
- [ ] **Step 3: Implement.** Repo nạp file vào bộ nhớ lúc `createRepos`, dựng index `canonicalUrl→id`, `contentHash→id`, `topicId→claims`; mọi ghi qua `withLock` + validate zod rồi mới ghi đĩa. Lỗi ghi → throw, không ghi nửa chừng.
- [ ] **Step 4: Chạy, thấy PASS.**

### Task 3: Knowledge base + tài liệu nghiên cứu 17 mục

**Files:**
- Create: `trendmind/src/kb/{categories,render,kb}.mjs`, `trendmind/knowledge/<6 category>/.gitkeep`
- Test: `trendmind/test/kb.test.mjs`

**Interfaces:**
- Consumes: `CATEGORIES`, `ClaimSchema` (Task 2).
- Produces: `SECTIONS: string[]` (đúng 17 tiêu đề: Research question, Executive summary, Background and context, Verified developments, Technologies and protocols, Key companies and market players, Real-world use cases, Business opportunities, Technical opportunities, Risks and limitations, Vietnam market relevance, Short-term outlook (1-3 months), Medium-term outlook (6-12 months), Long-term outlook (1-3 years), Sources and citations, Unresolved questions, Last updated); `renderResearchDoc(doc: ResearchDoc): string` (Markdown); `writeResearchDoc(knowledgeDir, category, slug, doc): Promise<{mdPath, jsonPath}>` (ghi `.md` + `.json` metadata); `listResearchDocs(knowledgeDir): ResearchMeta[]`; `readResearchDoc(knowledgeDir, category, slug)`.

- [ ] **Step 1: Viết test.** Markdown render có đủ 17 tiêu đề theo đúng thứ tự; section rỗng in `_Chưa có dữ liệu_` (không bịa); mỗi claim trong "Verified developments" in nhãn kind và danh sách `[n]` trỏ tới "Sources and citations" gồm url, publisher, publishedAt, retrievedAt; claim `inference/hypothesis/prediction` in nhãn rõ và không có `[n]`; category lạ → throw; slug có `../` → throw (path traversal).
- [ ] **Step 2: Chạy, thấy FAIL.**
- [ ] **Step 3: Implement.** Template tĩnh, không gọi LLM.
- [ ] **Step 4: Chạy, thấy PASS.**

### Task 4: Dashboard shell + API đọc + seed demo (Overview, Library, Topic detail, Sources, Settings)

**Files:**
- Create: `trendmind/src/server/{api,server}.mjs`, `trendmind/src/server/public/{index.html,app.js,style.css}`, `trendmind/seed/{sources,topics,claims,documents}.json` (nhỏ, nhãn `demo: true`), `trendmind/src/seed.mjs` (`loadSeed(repos)`)
- Modify: `trendmind/cli.mjs` (lệnh `serve`, `seed`)
- Test: `trendmind/test/api.test.mjs`

**Interfaces:**
- Consumes: `createRepos`, KB functions (Task 3).
- Produces: `startServer({repos, config, knowledgeDir}): Promise<{url, close}>` bind `127.0.0.1`; từ chối Host khác `127.0.0.1`/`localhost` (403). `GET /api/overview`, `/api/topics`, `/api/topics/:id` (kèm claims + evidence + score history), `/api/library`, `/api/sources`, `/api/settings` (không bao giờ trả giá trị khoá, chỉ `hasApiKey: boolean`). Dữ liệu `demo:true` trả kèm cờ để UI hiện nhãn "DEMO". Hash routing `#/overview`, `#/library`, `#/topic/:id`, `#/sources`, `#/settings`; điều hướng bàn phím.

- [ ] **Step 1: Viết test.** Server bật cổng ngẫu nhiên; `GET /api/topics` có phần tử `demo:true` sau `loadSeed`; `Host: evil.com` → 403; `/api/settings` không chứa chuỗi khoá khi đặt `ANTHROPIC_API_KEY=secret123`; `GET /api/topics/unknown` → 404 JSON.
- [ ] **Step 2: Chạy, thấy FAIL.**
- [ ] **Step 3: Implement.** Dark theme, ưu tiên khả năng đọc; mỗi claim hiện nhãn kind + liên kết mở evidence (url, publisher, ngày). Không framework.
- [ ] **Step 4: Chạy test PASS; chạy `node trendmind/cli.mjs seed && node trendmind/cli.mjs serve`, mở trong Browser pane, chụp ảnh 5 màn, kiểm không lỗi console.**

### Task 5: HTTP util + collector interface + feed parser + ingest

**Files:**
- Create: `trendmind/src/util/http.mjs`, `trendmind/src/collectors/{base,feed,manual}.mjs`
- Test: `trendmind/test/http.test.mjs`, `trendmind/test/feed.test.mjs`, `trendmind/test/ingest.test.mjs`, `trendmind/test/fixtures/{rss.xml,atom.xml}`

**Interfaces:**
- Consumes: `repos` (Task 2), `canonicalUrl`, `parseDate`.
- Produces:
  - `createHttp({fetchImpl?, sleep?, now?, userAgent?, maxRetries?=3}): {get(url, {headers?, respectRobots?=false, etag?}): Promise<{status, text, headers, notModified}>}` — retry 429/5xx/lỗi mạng với backoff mũ + jitter, tôn trọng `Retry-After`, hết retry thì throw `HttpError{status, url}`; `respectRobots` đọc `/robots.txt` (cache theo host) và throw `RobotsDisallowed`; User-Agent chung `trendmind/0.1`.
  - `base.mjs`: kiểu `RawItem {url, title, publisher?, author?, publishedAt: string|null, updatedAt: string|null, excerpt?, raw?}`; interface `Collector {id: string, kind: string, fetch(ctx): AsyncIterable<RawItem>}`; `runCollector(collector, {repos, http, now}): Promise<{fetched, added, duplicates, error?: string}>` — luôn ghi `runs` và cập nhật `sources.lastOkAt/failCount`; lỗi một nguồn không dừng nguồn khác.
  - `feed.mjs`: `parseFeed(xml: string): RawItem[]` (RSS 2.0 + Atom, giải mã entity và CDATA); `createFeedCollector({id, url}): Collector`. `manual.mjs`: `addManualItem(repos, {url, title, note?, publishedAt?})`.

- [ ] **Step 1: Viết test.** http: 429 kèm `Retry-After: 2` → `sleep` được gọi với ~2000ms rồi thành công; 500 liên tiếp hết retry → `HttpError`; robots `Disallow: /private` → `RobotsDisallowed` và không gọi URL đích. feed: fixture RSS + Atom ra đúng số item; item thiếu `pubDate` hoặc `pubDate` rác → `publishedAt === null` (Review Focus 1); CDATA/entity giải mã đúng. ingest: chạy hai lần cùng feed → lần hai `added:0, duplicates:N`; hai item khác URL tracking cùng bài → `added:1`; collector throw → `error` set, `failCount` +1, không throw ra ngoài.
- [ ] **Step 2: Chạy, thấy FAIL.**
- [ ] **Step 3: Implement.** Parser XML tối thiểu bằng regex/tokenizer an toàn (không `eval`, không tải DTD ngoài).
- [ ] **Step 4: Chạy, thấy PASS.**

### Task 6: Collectors HN, arXiv, GitHub

**Files:**
- Create: `trendmind/src/collectors/{hackernews,arxiv,github}.mjs`
- Test: `trendmind/test/collectors.test.mjs`, `trendmind/test/fixtures/{hn-items.json,arxiv.xml,github-search.json}`

**Interfaces:**
- Consumes: `Collector`, `RawItem`, `createHttp` (Task 5).
- Produces: `createHackerNewsCollector({http, minPoints?=50, keywords}): Collector` (API Firebase `https://hacker-news.firebaseio.com/v0`: `topstories`, `item/<id>`); `createArxivCollector({http, categories, keywords, maxResults}): Collector` (API `https://export.arxiv.org/api/query`, Atom; giãn ≥3 giây giữa các lần gọi theo hướng dẫn arXiv); `createGithubCollector({http, token?, queries}): Collector` (REST `https://api.github.com/search/repositories`; thêm `Authorization` chỉ khi có token; thu `stars` để Momentum tính tăng sao theo thời gian qua các lần chạy); mỗi collector có hàm thuần `parse*(json|xml) → RawItem[]` được test độc lập.

- [ ] **Step 1: Viết test** cho từng hàm `parse*` với fixture (số item, trường title/url/publishedAt đúng; item HN không có `url` dùng link `news.ycombinator.com/item?id=`; lọc `minPoints`); GitHub: header `Authorization` có mặt khi có token và vắng khi không; rate limit `x-ratelimit-remaining: 0` → collector dừng sớm và báo lỗi rõ, không retry vô hạn.
- [ ] **Step 2: Chạy, thấy FAIL.**
- [ ] **Step 3: Implement.** Mỗi collector chỉ lấy metadata + excerpt công khai, không tải toàn văn trang.
- [ ] **Step 4: Chạy, thấy PASS.**

### Task 7: Source catalog, độ tin cậy, quản lý nguồn

**Files:**
- Create: `trendmind/sources/catalog.json`, `trendmind/src/collectors/catalog.mjs`
- Modify: `trendmind/src/server/api.mjs` (+ `POST /api/sources`, `PATCH /api/sources/:id`, `POST /api/sources/:id/run`), `trendmind/public/app.js` (màn Source Management), `trendmind/cli.mjs` (`collect`, `source add`)
- Test: `trendmind/test/catalog.test.mjs`

**Interfaces:**
- Produces: `catalog.json` mỗi mục `{id, type, name, url, tier: 1|2|3, enabled, verified: boolean, notes}`; chỉ HN/arXiv/GitHub API được `verified:true` sẵn; mọi feed khác (Google Search Central, blog hãng AI, tài liệu giao thức thanh toán…) để `verified:false, enabled:false` cho tới khi được kiểm bằng `trendmind source verify <id>` (tải thử, parse ra ≥1 item). Reddit/Product Hunt `enabled:false` + ghi chú cần credential. `reliabilityScore(source, history): number` (0–100: tier cơ bản ± điều chỉnh theo `failCount`/tỉ lệ lỗi). `buildCollectors(repos, config, http): Collector[]` chỉ gồm nguồn `enabled && verified`.

- [ ] **Step 1: Viết test.** Nguồn `enabled:true, verified:false` không nằm trong `buildCollectors`; `reliabilityScore` tier 1 > tier 3 và giảm khi `failCount` tăng; thêm nguồn thủ công qua API lưu vào `sources.json` với tier do người dùng chọn; URL không phải http(s) → 400.
- [ ] **Step 2: Chạy, thấy FAIL.**
- [ ] **Step 3: Implement.** Màn Source Management hiện tier, độ tin cậy, lần chạy gần nhất, lỗi gần nhất.
- [ ] **Step 4: Chạy test PASS; kiểm màn trong Browser pane.**

### Task 8: LLM provider interface + offline + claude-cli + anthropic

**Files:**
- Create: `trendmind/src/llm/{provider,offline,claude-cli,anthropic,index}.mjs`
- Test: `trendmind/test/llm.test.mjs`

**Interfaces:**
- Consumes: `Config.llm` (Task 1), `findClaude`/`spawnClaude` từ `generator/claude.mjs` (đọc trước khi dùng; nếu không tái dùng được thì tự spawn `claude -p --tools ""` trong thư mục tạm trống như `generator/rewrite.mjs`).
- Produces: `LlmProvider { name: string, complete<T>({system: string, prompt: string, schema: ZodType<T>, maxTokens?}): Promise<{data: T, usage: {inTokens, outTokens, costUsd: number|null}}> }`; `createProvider(config, {spawnImpl?, sdkImpl?}): Promise<{provider: LlmProvider, warnings: string[]}>`. `complete` yêu cầu JSON, parse + validate bằng `schema`, sai thì thử lại 1 lần kèm thông báo lỗi, vẫn sai → throw `LlmOutputError`.
  `offline`: không gọi mạng; trả kết quả theo luật cho các schema đã đăng ký (phân loại theo từ khoá, trích câu đầu), schema lạ → throw `NotSupportedOffline`.

- [ ] **Step 1: Viết test.** (Review Focus 6) `createProvider({llm:{provider:'claude-cli'}})` khi `findClaude` không thấy → trả provider `offline` + warning; provider `anthropic` không có `ANTHROPIC_API_KEY` → lùi `offline` + warning; `complete` với `spawnImpl` giả trả JSON sai schema lần 1 và đúng lần 2 → thành công; sai 2 lần → `LlmOutputError`; `usage.costUsd` tính bằng `costOf` từ `generator/config.mjs` cho `anthropic`, `null` cho `claude-cli`.
- [ ] **Step 2: Chạy, thấy FAIL.**
- [ ] **Step 3: Implement.** Không import SDK ngoài `llm/anthropic.mjs`. Prompt hệ thống cho mọi provider kèm quy tắc: không bịa nguồn.
- [ ] **Step 4: Chạy, thấy PASS.**

### Task 9: Evidence validator + research workflows

**Files:**
- Create: `trendmind/src/research/{evidence,workflows,index}.mjs`
- Modify: `trendmind/src/server/api.mjs` (+ `POST /api/research/run`), `trendmind/public/app.js` (màn Deep Research Workspace), `trendmind/cli.mjs` (`research <workflow> <topicId>`)
- Test: `trendmind/test/research.test.mjs`

**Interfaces:**
- Consumes: `LlmProvider` (Task 8), `repos` (Task 2), `writeResearchDoc` (Task 3).
- Produces: `validateClaims(rawClaims, repos): {accepted: Claim[], rejected: {claim, reason: 'no_evidence'|'unknown_document'|'quote_not_in_document'}[]}` — quote phải là chuỗi con (so sánh sau chuẩn hoá khoảng trắng) của `document.excerpt`/nội dung đã lưu. `WORKFLOWS = ['discover','deep','verify','compare','technology','landscape','business','vietnam','forecast']`; `runWorkflow(name, {topicId, repos, llm, now}): Promise<{accepted: number, rejected: number, docPath?: string}>`. Workflow `verify` đánh dấu mâu thuẫn bằng `conflictGroup`; `forecast` chỉ sinh claim kind `prediction` kèm `confidence`; `business` với chủ đề `agent-economy` luôn gắn `hypothesis` cho mệnh đề B2A trừ khi có evidence.

- [ ] **Step 1: Viết test** với `llm` giả. (Review Focus 3) claim có quote không nằm trong document → rejected `quote_not_in_document`; `documentId` lạ → `unknown_document`; kind `verified_fact` không evidence → `no_evidence`; `inference` không evidence → accepted; claim bị từ chối không xuất hiện trong `claims.jsonl`; workflow `forecast` không bao giờ tạo kind `verified_fact`; hai claim mâu thuẫn do LLM trả về cùng `conflictGroup` và cả hai hiển thị trong doc.
- [ ] **Step 2: Chạy, thấy FAIL.**
- [ ] **Step 3: Implement.** Workflow nhận bằng chứng bằng cách đưa vào prompt danh sách `{documentId, title, publisher, publishedAt, excerpt}`; chỉ cho LLM trích dẫn từ danh sách đó.
- [ ] **Step 4: Chạy test PASS; chạy một workflow thật bằng `claude-cli` trên topic seed, kiểm thủ công doc sinh ra, ghi kết quả.**

### Task 10: Scoring engine + Trend Radar

**Files:**
- Create: `trendmind/src/scoring/{engine,buckets}.mjs`
- Modify: `trendmind/src/server/api.mjs` (+ `GET /api/radar`, `POST /api/topics/:id/adjust`), `trendmind/public/app.js` (màn Trend Radar)
- Test: `trendmind/test/scoring.test.mjs`

**Interfaces:**
- Consumes: `Config.scoring`, `repos`, `LlmProvider`.
- Produces: `computeScore(c: Components, w: Weights): number` (làm tròn 1 chữ số, kiểm 0–100, throw nếu ngoài khoảng); `bucketOf(c: Components, t: BucketThresholds): 'trending_now'|'emerging'|'long_term'|'unclassified'`; `confidenceOf({evidenceCount, distinctSources, tier1Sources}): 'low'|'medium'|'high'`; `scoreTopic(topicId, {repos, config, llm?, now}): Promise<ScoreRecord>` — Momentum và Credibility tính từ dữ liệu (số nguồn độc lập trong 7/30 ngày, tăng sao GitHub/điểm HN so với lần trước, `reliabilityScore`); bốn thành phần còn lại do LLM hoặc luật đề xuất kèm `rationale` và `evidenceIds`; `effective(topicId, repos): Components` áp dụng `adjustments` (không đổi bản ghi gốc). `ScoreRecord` lưu `configVersion`, `components`, `total`, `bucket`, `confidence`, `rationale`.

- [ ] **Step 1: Viết test.** (Review Focus 7) công thức: components đều 100 → 100; đều 0 → 0; `{momentum:80, growth:60, business:50, viral:40, differentiation:30, credibility:70}` → `0.25*80+0.20*60+0.20*50+0.15*40+0.10*30+0.10*70 = 58`; điểm 101 hoặc -1 → throw; chạy `scoreTopic` hai lần → `history` có 2 dòng, dòng cũ không đổi; `adjust` thêm dòng `adjustments` và `effective` đổi, `history` gốc giữ nguyên; `confidenceOf` ít evidence/một nguồn → `low`; mỗi record có `rationale` không rỗng; không có chuỗi "chắc chắn"/"guaranteed" trong rationale mẫu offline.
- [ ] **Step 2: Chạy, thấy FAIL.**
- [ ] **Step 3: Implement.** Radar chia ba cột theo bucket, mỗi thẻ hiện total, confidence, rationale, nút "xem evidence" và "chỉnh điểm".
- [ ] **Step 4: Chạy test PASS; kiểm màn Radar trong Browser pane.**

### Task 11: Content generation + cổng duyệt

**Files:**
- Create: `trendmind/src/content/{series,generate,check,approval}.mjs`
- Modify: `trendmind/src/server/api.mjs` (+ `/api/ideas`, `/api/scripts`, `POST /api/scripts/:id/{submit,approve,reject}`), `trendmind/public/app.js` (Content Studio + Video Script Editor)
- Test: `trendmind/test/content.test.mjs`

**Interfaces:**
- Consumes: `LlmProvider`, `repos`, claims đã có evidence.
- Produces: `SERIES` (4 series, mỗi cái có `id`, `tên`, `categories` ưu tiên); `generateIdeas(topicId, {repos, llm}): Promise<Idea[]>` (3–5 góc khác biệt: audience, vấn đề, title); `generateScript(ideaId, {repos, llm}): Promise<Script>` đủ trường: `hook3s, script30, script45, script60, voiceover, caption, cta, hashtags, visuals, platformVariants{youtubeShorts,facebookReels,instagramReels}, citations[claimId]`; `checkScript(script, claims, {bannedWords}): Issue[]` — mọi số liệu/mệnh đề thực tế trong script phải khớp một `claimId` trong `citations`, phát hiện từ giật gân theo `bannedWords` cấu hình; `transition(repos, scriptId, to, actor): Script` theo máy trạng thái `draft→pending_approval→approved→exported`, cũng cho `pending_approval→draft` (từ chối); `approved` chỉ đặt được bởi `actor.type === 'human'`.

- [ ] **Step 1: Viết test.** `draft→approved` trực tiếp → throw; `actor.type==='system'` approve → throw; script có số "40%" không khớp claim nào → `checkScript` trả issue `unsupported_number`; script chứa từ cấm → issue `sensational`; chỉ cho tạo script từ topic có ≥1 claim accepted; script sinh bằng offline vẫn đủ các trường bắt buộc (script30/45/60 không rỗng); `hashtags` có thuật ngữ tiếng Anh giữ nguyên.
- [ ] **Step 2: Chạy, thấy FAIL.**
- [ ] **Step 3: Implement.** Prompt yêu cầu tiếng Việt trước, giữ thuật ngữ Anh, không dự đoán thiếu căn cứ. Editor hiện issue của `checkScript` cạnh từng đoạn; nút Approve chỉ bật khi không còn issue mức lỗi.
- [ ] **Step 4: Chạy test PASS; sinh một script thật bằng `claude-cli`, đọc thủ công, kiểm trong Browser pane.**

### Task 12: Export sang LumReels

**Files:**
- Create: `trendmind/src/content/export-lumreels.mjs`
- Modify: `trendmind/cli.mjs` (`export <scriptId> --template <id> --duration <s>`), `trendmind/src/server/api.mjs` (+ `POST /api/scripts/:id/export`)
- Test: `trendmind/test/export.test.mjs`

**Interfaces:**
- Consumes: `createJob(input)` và `rewriteScript` từ `generator/` (đọc chữ ký thực trong `generator/jobs.mjs:116` và `generator/rewrite.mjs` trước khi dùng; nhận hàm qua tham số để test).
- Produces: `exportToLumreels(scriptId, {repos, lumreels: {createJob}, templateId, durationS}): Promise<{jobId}>` — throw `NotApproved` nếu `status !== 'approved'`; sau khi thành công chuyển `exported` và lưu `jobId`; nội dung gửi là `voiceover` + `caption` của đúng độ dài đã chọn (30/45/60).

- [ ] **Step 1: Viết test.** script `draft`/`pending_approval` → `NotApproved` và `createJob` không được gọi; `approved` → gọi `createJob` đúng một lần với `templateId`, `durationS`, `content` khác rỗng; gọi lần hai trên script `exported` → throw (không tạo job trùng).
- [ ] **Step 2: Chạy, thấy FAIL.**
- [ ] **Step 3: Implement.** Không import gì khác từ lumreels ngoài `generator/jobs.mjs`/`rewrite.mjs`.
- [ ] **Step 4: Chạy test PASS. Chạy `export` thật trên một script đã duyệt với lumreels `manual` mode, xác nhận job xuất hiện ở `jobs/`.**

### Task 13: Performance import + analytics

**Files:**
- Create: `trendmind/src/performance/{csv,analyze,recommend}.mjs`
- Modify: `trendmind/src/server/api.mjs` (+ `/api/publications`, `/api/metrics`, `POST /api/metrics/import`, `GET /api/analytics`), `trendmind/public/app.js` (Published Content + Performance Analytics), `trendmind/cli.mjs` (`metrics import <file.csv>`)
- Test: `trendmind/test/performance.test.mjs`, `trendmind/test/fixtures/metrics.csv`

**Interfaces:**
- Produces: `parseMetricsCsv(text: string): {rows: Metric[], errors: {line: number, message: string}[]}` — cột `publicationId, platform(youtube_shorts|facebook_reels|instagram_reels), capturedAt, views, reach, avgWatchTimeS, retention, completionRate, likes, comments, shares, saves, followersGained`; `analyze(metrics, publications, scripts): AnalyticsReport` gồm `topTopics, topHooks, topAngles, bestDuration (30|45|60), platformDiff, sampleSize, warnings`; `recommend(report): Recommendation[]` kèm `basedOnN`; nếu `sampleSize < minSample` (cấu hình, mặc định 5) trả `warnings:['insufficient_data']` và không đưa ra khuyến nghị mạnh.

- [ ] **Step 1: Viết test.** (Review Focus 5) CSV có BOM + trường `"giá, rẻ"` trong ngoặc kép + tiếng Việt có dấu parse đúng; ô trống → `null`, không phải `0`; dòng `views=abc` → có trong `errors` với số dòng, các dòng còn lại vẫn nhận; nền tảng lạ → error; `analyze` với 0 dòng → báo cáo rỗng không chia cho 0 (không `NaN`); 3 dòng (< `minSample`) → `insufficient_data`; `bestDuration` chọn đúng nhóm có completionRate trung bình cao nhất trên fixture; tổng hợp bỏ qua `null` thay vì coi là 0.
- [ ] **Step 2: Chạy, thấy FAIL.**
- [ ] **Step 3: Implement.** Hỗ trợ cả nhập tay (form UI → cùng schema `MetricSchema`).
- [ ] **Step 4: Chạy test PASS; nhập `fixtures/metrics.csv` qua UI, kiểm màn Analytics (số liệu fixture hiển thị nhãn "DEMO").**

### Task 14: Automation + lịch + Settings

**Files:**
- Create: `trendmind/src/automation/{jobs,schedule}.mjs`
- Modify: `trendmind/cli.mjs` (`run <job>`, `run-due`), `trendmind/src/server/api.mjs` (`GET/PUT /api/settings/schedules`), `trendmind/public/app.js` (màn Settings đầy đủ), `docs/trendmind/automation.md` (tạo ở Task 16)
- Test: `trendmind/test/automation.test.mjs`

**Interfaces:**
- Produces: `JOBS = ['collect-daily','report-daily','research-weekly','ideas','refresh','performance-report']`; `runJob(name, {repos, config, http, llm, now}): Promise<JobRun>` — ghi `runs.jsonl`; `report-daily` ghi Markdown vào `trendmind/knowledge/reports/YYYY-MM-DD.md`; `isDue(cron: string, lastRunAt: string|null, now: Date): boolean` (cron 5 trường, đủ cho `m h * * dow`). `research-weekly`/`ideas` chỉ sinh bản **draft**, không bao giờ chuyển trạng thái `approved`/`exported`.

- [ ] **Step 1: Viết test.** `isDue("0 6 * * *", null, now)` đúng giờ → true, đã chạy trong cùng khoảng → false; cron sai cú pháp → throw khi load config; mọi job chạy xong có dòng `runs` với `status`; job lỗi một nguồn vẫn hoàn thành và ghi `status:'partial'`; không job nào đổi script sang `approved`/`exported` (kiểm bằng test trên toàn bộ `JOBS`); không tồn tại code path nào gọi API đăng bài (grep test: không có `publish`/`upload` trong `trendmind/src/automation`).
- [ ] **Step 2: Chạy, thấy FAIL.**
- [ ] **Step 3: Implement.** Lịch trong `trendmind.config.json`; hướng dẫn `launchd`/`cron` gọi `npm run tm -- run-due` trong tài liệu.
- [ ] **Step 4: Chạy test PASS; chạy `npm run tm -- run collect-daily` thật (mạng thật, HN + arXiv), ghi số item thu được.**

### Task 15: Báo cáo mẫu thật + kịch bản mẫu

**Files:**
- Create: `trendmind/knowledge/<category>/*.md|json` (ít nhất 1 báo cáo mỗi category, tối thiểu 3 category đầy đủ trước), `trendmind/seed/scripts.json`
- Test: `trendmind/test/samples.test.mjs`

**Interfaces:**
- Consumes: toàn bộ pipeline Task 5–11; công cụ WebSearch/WebFetch của phiên làm việc để lấy nguồn thật.

- [ ] **Step 1: Viết test** quét mọi báo cáo mẫu: đủ 17 mục; mọi claim kind cần evidence đều có URL + publisher + `retrievedAt`; không claim nào có `quote` rỗng; mọi URL trong doc xuất hiện trong `documents.jsonl` của dữ liệu mẫu.
- [ ] **Step 2: Chạy, thấy FAIL.**
- [ ] **Step 3: Nghiên cứu thật:** thu thập nguồn qua collectors + tìm web; mỗi nguồn kiểm bằng cách mở thật; chạy workflow, xem lại thủ công. Chỗ nào không xác minh được ghi "chưa xác minh". Agent economy/B2A giữ `hypothesis`. Sinh 4 kịch bản mẫu (mỗi series một cái) từ các báo cáo đó, qua `checkScript`, để ở trạng thái `draft`/`pending_approval` (không tự duyệt).
- [ ] **Step 4: Chạy test PASS; người dùng đọc và duyệt nội dung mẫu.**

### Task 16: Tài liệu + kiểm tra cuối

**Files:**
- Create: `docs/trendmind/{architecture,sources,cost,automation,limitations}.md`
- Modify: `README.md`, `README.vi.md` (một mục trỏ tới TRENDMIND), `CLAUDE.md` (cập nhật lệnh nếu đổi)

- [ ] **Step 1: Viết tài liệu** theo spec §5–§15: kiến trúc, lý do chọn lưu bằng file, danh mục nguồn (kèm `verified`), cách cài/chạy (`nvm use 22`, `npm install`, `npm run tm -- serve`), lịch tự động (cron/launchd mẫu), ước tính chi phí **đo thực tế** từ `usage` trong `runs.jsonl` của Task 9/11/14 (không dùng số phỏng đoán), giới hạn đã biết và roadmap (Ollama provider, SQLite nếu dữ liệu lớn, Reddit/Product Hunt khi có credential).
- [ ] **Step 2: Chạy toàn bộ:** `node --test "trendmind/test/**/*.test.mjs"` → tất cả PASS; `npm run tm -- serve` rồi duyệt đủ 11 màn trong Browser pane, ghi lại màn nào lỗi; `git status` kiểm không có khoá/`trendmind/data/` bị staged.
- [ ] **Step 3: Review:** chạy review toàn nhánh bằng subagent `model: "sonnet"` (superpowers:requesting-code-review), thêm `silent-failure-hunter` vì có nhiều xử lý lỗi nguồn/LLM; sửa mọi phát hiện thật.
