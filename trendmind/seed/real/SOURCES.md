# Nhật ký kiểm nguồn: bộ mẫu thật (seed/real)

Mục đích: giúp người duyệt kiểm tra thủ công. Mọi nguồn bên dưới được MỞ THẬT bằng curl -sL (User-Agent "TrendMind-research/0.1", 1 yêu cầu mỗi lần, nghỉ ~2 giây) ngày 2026-12-12; văn bản trang được rút thành text, và `excerpt` lưu trong `documents.json` là đoạn LIỀN MẠCH sao chép nguyên văn từ văn bản đó (khoảng trắng được gộp; khoảng trắng thừa trước dấu câu do thẻ HTML được bỏ). Mỗi `evidence.quote` là chuỗi con của `title + "\n" + excerpt` (kiểm bằng `validateClaims` trong `seed --real` và trong `test/samples.test.mjs`).

Giới hạn trung thực: "đã xác minh" ở đây chỉ nghĩa là **trang nguồn viết đúng như đoạn trích** tại thời điểm thu thập. Không có nghĩa là nội dung của nguồn đúng, và quote có mặt trong tài liệu không chứng minh nó ủng hộ claim (validator chỉ chứng minh trích dẫn có thật). Cần người đọc lại. Sau khi thu thập, đã kiểm robots.txt của các host: không có URL nào bị cấm cho user-agent này. Ngày thu thập (retrievedAt) là mtime của file tải về.

Trường `sourceTier` (primary/secondary) chỉ nói đây là trang của chính nhà xuất bản/đặc tả/bên chính thức hay là bản thuật lại; nó KHÔNG nói nguồn độc lập hay đúng. Test chỉ cho phép `verified_fact` dựa trên tài liệu tier primary.

Trạng thái của mọi bản ghi: `sample: true` (SAMPLE: đã kiểm nguồn thủ công, chưa duyệt bởi người). Không bản ghi nào `demo`.

## Nguồn đã dùng (26)

### doc_real_aiindex26
- URL: https://hai.stanford.edu/ai-index/2026-ai-index-report
- Nhà xuất bản: Stanford HAI
- Tiêu đề: The 2026 AI Index Report
- Tier: primary
- Ngày thu thập (retrievedAt): 2026-12-12T08:16:16.705Z
- Ngày đăng (publishedAt): trang không nêu (null)
- Dùng trong category: ai-ecosystem, ai-business
- Đã xác minh: đoạn trích dưới đây có trên trang (401 ký tự):
  > Industry produced over 90% of notable frontier models in 2025, and several of those models now meet or exceed human baselines on PhD-level science questions, multimodal reasoning, and competition mathematics. On a key coding benchmark—SWE-bench Verified—performance rose from 60% to near 100% in a single year. Organizational adoption reached 88%, and 4 in 5 university students now use generative AI.
- Không xác minh được / lưu ý: Trang không ghi ngày đăng; chưa mở báo cáo PDF đầy đủ nên chưa rõ định nghĩa "organizational adoption" và phương pháp đo.

### doc_real_epoch
- URL: https://epoch.ai/trends
- Nhà xuất bản: Epoch AI
- Tiêu đề: Trends in AI
- Tier: primary
- Ngày thu thập (retrievedAt): 2026-12-12T08:16:34.361Z
- Ngày đăng (publishedAt): trang không nêu (null)
- Dùng trong category: ai-ecosystem
- Đã xác minh: đoạn trích dưới đây có trên trang (245 ký tự):
  > What drives AI progress? The story is dominated by scale. Training AI systems with more compute, power and data has consistently led to better performance. Since 2020, the compute used to train frontier language models has increased 5× per year.
- Không xác minh được / lưu ý: Trang dashboard cập nhật liên tục, không có ngày đăng cố định; chưa kiểm dữ liệu gốc phía sau.

### doc_real_dsr1
- URL: https://arxiv.org/abs/2501.12948
- Nhà xuất bản: arXiv (DeepSeek-AI)
- Tiêu đề: DeepSeek-R1: Incentivizing Reasoning Capability in LLMs via Reinforcement Learning
- Tier: primary
- Ngày thu thập (retrievedAt): 2026-12-12T08:16:07.923Z
- Ngày đăng (publishedAt): 2025-01-22T00:00:00.000Z
- Dùng trong category: ai-ecosystem
- Đã xác minh: đoạn trích dưới đây có trên trang (339 ký tự):
  > Here we show that the reasoning abilities of LLMs can be incentivized through pure reinforcement learning (RL), obviating the need for human-labeled reasoning trajectories. The proposed RL framework facilitates the emergent development of advanced reasoning patterns, such as self-reflection, verification, and dynamic strategy adaptation.
- Không xác minh được / lưu ý: Chỉ đọc phần Abstract trên arXiv; chưa đọc paper, chưa tái lập kết quả.

### doc_real_llama3
- URL: https://arxiv.org/abs/2407.21783
- Nhà xuất bản: arXiv (Meta)
- Tiêu đề: The Llama 3 Herd of Models
- Tier: primary
- Ngày thu thập (retrievedAt): 2026-12-12T08:16:05.677Z
- Ngày đăng (publishedAt): 2024-07-31T00:00:00.000Z
- Dùng trong category: ai-ecosystem
- Đã xác minh: đoạn trích dưới đây có trên trang (284 ký tự):
  > Our largest model is a dense Transformer with 405B parameters and a context window of up to 128K tokens. This paper presents an extensive empirical evaluation of Llama 3. We find that Llama 3 delivers comparable quality to leading language models such as GPT-4 on a plethora of tasks.
- Không xác minh được / lưu ý: Chỉ đọc Abstract; kết quả so sánh với GPT-4 do chính Meta tự đánh giá, chưa kiểm độc lập.

### doc_real_mcpintro
- URL: https://www.anthropic.com/news/model-context-protocol (canonical: https://anthropic.com/news/model-context-protocol)
- Nhà xuất bản: Anthropic
- Tiêu đề: Introducing the Model Context Protocol
- Tier: primary
- Ngày thu thập (retrievedAt): 2026-12-12T08:15:01.472Z
- Ngày đăng (publishedAt): 2024-11-25T00:00:00.000Z
- Dùng trong category: ai-ecosystem, ai-agents
- Đã xác minh: đoạn trích dưới đây có trên trang (323 ký tự):
  > The Model Context Protocol is an open standard that enables developers to build secure, two-way connections between their data sources and AI-powered tools. The architecture is straightforward: developers can either expose their data through MCP servers or build AI applications (MCP clients) that connect to these servers.
- Không xác minh được / lưu ý: Ngày đăng (25/11/2024) lấy từ trang. Chưa kiểm GitHub của MCP.

### doc_real_googleai
- URL: https://developers.google.com/search/docs/fundamentals/ai-optimization-guide
- Nhà xuất bản: Google Search Central
- Tiêu đề: Google's Guide to Optimizing for Generative AI Features on Google Search
- Tier: primary
- Ngày thu thập (retrievedAt): 2026-12-12T08:15:08.109Z
- Ngày đăng (publishedAt): trang không nêu (null) · cập nhật (updatedAt): 2026-12-02
- Dùng trong category: ai-seo-geo
- Đã xác minh: đoạn trích dưới đây có trên trang (477 ký tự):
  > "AEO" stands for "answer engine optimization" and "GEO" for "generative engine optimization". These are both terms you may see used to describe work specifically focused on improving visibility in AI search experiences. From Google Search's perspective, optimizing for generative AI search is optimizing for the search experience, and thus still SEO. If you're considering third-party "AEO" or "GEO" advice or services, review our guidance on evaluating third-party SEO advice.
- Không xác minh được / lưu ý: Trang ghi "Last updated 2026-12-02 UTC" (đưa vào updatedAt), không ghi ngày đăng. Trang tự tham chiếu một số mục khác chưa mở.

### doc_real_geopaper
- URL: https://arxiv.org/abs/2311.09735
- Nhà xuất bản: arXiv (Aggarwal et al.; KDD 2024)
- Tiêu đề: GEO: Generative Engine Optimization
- Tier: primary
- Ngày thu thập (retrievedAt): 2026-12-12T08:15:23.431Z
- Ngày đăng (publishedAt): 2023-11-16T00:00:00.000Z · cập nhật (updatedAt): 2024-06-28
- Dùng trong category: ai-seo-geo
- Đã xác minh: đoạn trích dưới đây có trên trang (259 ký tự):
  > Through rigorous evaluation, we demonstrate that GEO can boost visibility by up to $40\%$ in generative engine responses. Moreover, we show the efficacy of these strategies varies across domains, underscoring the need for domain-specific optimization methods.
- Không xác minh được / lưu ý: Chỉ đọc Abstract trang arXiv (ghi "Submitted on 16 Nov 2023", bản v3 sửa 28 Jun 2024, "Accepted to KDD 2024"); toàn văn xem doc_real_geofull. Ký hiệu toán "$40\%$" giữ nguyên như trên trang.

### doc_real_googlemyths
- URL: https://developers.google.com/search/docs/fundamentals/ai-optimization-guide?hl=en
- Nhà xuất bản: Google Search Central
- Tiêu đề: Google's Guide to Optimizing for Generative AI Features on Google Search: Mythbusting
- Tier: primary
- Ngày thu thập (retrievedAt): 2026-12-26T15:26:16.166Z
- Ngày đăng (publishedAt): không rõ
- Dùng trong category: ai-seo-geo
- Đã xác minh: từng đoạn dưới đây có trên trang; " […] " là chỗ lược giữa các đoạn:
  > Here are a few things you can ignore for Google Search […] Google Search itself doesn't use them […] There's no requirement to break your content into tiny pieces for AI to better understand it […] You don't need to write in a specific way just for generative AI search

### doc_real_geofull
- URL: https://arxiv.org/html/2311.09735
- Nhà xuất bản: arXiv (Aggarwal et al.; KDD 2024)
- Tiêu đề: GEO: Generative Engine Optimization (full text)
- Tier: primary
- Ngày thu thập (retrievedAt): 2026-12-26T15:26:16.166Z
- Ngày đăng (publishedAt): 2023-11-16T00:00:00.000Z
- Dùng trong category: ai-seo-geo
- Đã xác minh: từng đoạn dưới đây có trên trang; " […] " là chỗ lược giữa các đoạn:
  > simple methods like Keyword Stuffing traditionally used in SEO don’t perform well […] our top-performing methods, Cite Sources, Quotation Addition, and Statistics Addition, achieved a relative improvement of 30-40% on the Position-Adjusted Word Count metric […] we evaluate them on Perplexity.ai, a real deployed Generative Engine with a large user base […] We evaluate all our methods on a subset of 200 samples of our test set

### doc_real_openaibots
- URL: https://developers.openai.com/api/docs/bots
- Nhà xuất bản: OpenAI
- Tiêu đề: Overview of OpenAI Crawlers
- Tier: primary
- Ngày thu thập (retrievedAt): 2026-12-12T08:15:26.111Z
- Ngày đăng (publishedAt): trang không nêu (null)
- Dùng trong category: ai-seo-geo
- Đã xác minh: đoạn trích dưới đây có trên trang (252 ký tự):
  > OAI-SearchBot is for search. OAI-SearchBot is used to surface websites in search results in ChatGPT’s search features. Sites that are opted out of OAI-SearchBot will not be shown in ChatGPT search answers, though can still appear as navigational links.
- Không xác minh được / lưu ý: Trang không ghi ngày. Chưa kiểm hành vi crawler thực tế trên log máy chủ.

### doc_real_pplxbots
- URL: https://docs.perplexity.ai/docs/resources/perplexity-crawlers
- Nhà xuất bản: Perplexity
- Tiêu đề: Perplexity Crawlers
- Tier: primary
- Ngày thu thập (retrievedAt): 2026-12-12T08:15:29.276Z
- Ngày đăng (publishedAt): trang không nêu (null)
- Dùng trong category: ai-seo-geo
- Đã xác minh: đoạn trích dưới đây có trên trang (145 ký tự):
  > PerplexityBot is designed to surface and link websites in search results on Perplexity. It is not used to crawl content for AI foundation models.
- Không xác minh được / lưu ý: Trang không ghi ngày. Chưa kiểm hành vi crawler thực tế.

### doc_real_googlecrawl
- URL: https://developers.google.com/crawling/docs/crawlers-fetchers/google-common-crawlers
- Nhà xuất bản: Google Crawling Infrastructure
- Tiêu đề: Google's common crawlers and user agents
- Tier: primary
- Ngày thu thập (retrievedAt): 2026-12-12T08:16:46.891Z
- Ngày đăng (publishedAt): trang không nêu (null) · cập nhật (updatedAt): 2026-12-04
- Dùng trong category: ai-seo-geo
- Đã xác minh: đoạn trích dưới đây có trên trang (192 ký tự):
  > Google-Extended doesn't have a separate HTTP request user agent string. Crawling is done with existing Google user agent strings; the robots.txt user-agent token is used in a control capacity.
- Không xác minh được / lưu ý: Trang ghi "Last updated 2026-12-04 UTC" (updatedAt). URL cuối sau chuyển hướng là developers.google.com/crawling/docs/...

### doc_real_baa
- URL: https://www.anthropic.com/research/building-effective-agents (canonical: https://anthropic.com/research/building-effective-agents)
- Nhà xuất bản: Anthropic
- Tiêu đề: Building effective AI agents
- Tier: primary
- Ngày thu thập (retrievedAt): 2026-12-12T08:15:04.389Z
- Ngày đăng (publishedAt): 2024-12-19T00:00:00.000Z
- Dùng trong category: ai-agents
- Đã xác minh: đoạn trích dưới đây có trên trang (317 ký tự):
  > When building applications with LLMs, we recommend finding the simplest solution possible, and only increasing complexity when needed. This might mean not building agentic systems at all. Agentic systems often trade latency and cost for better task performance, and you should consider when this tradeoff makes sense.
- Không xác minh được / lưu ý: Ngày đăng (19/12/2024) lấy từ trang. Trang có ghi chú rằng nhiều công cụ trong bài đã thay đổi từ 12/2024 (không dùng làm evidence; chỉ nêu ở phần nền).

### doc_real_mcpspec
- URL: https://modelcontextprotocol.io/specification/2026-07-28
- Nhà xuất bản: Model Context Protocol
- Tiêu đề: Specification - Model Context Protocol (version 2026-07-28)
- Tier: primary
- Ngày thu thập (retrievedAt): 2026-12-12T08:15:37.218Z
- Ngày đăng (publishedAt): trang không nêu (null)
- Dùng trong category: ai-agents
- Đã xác minh: đoạn trích dưới đây có trên trang (486 ký tự):
  > Tools represent arbitrary code execution and must be treated with appropriate caution. In particular, descriptions of tool behavior such as annotations should be considered untrusted, unless obtained from a trusted server. Hosts must obtain explicit user consent before invoking any tool Users should understand what each tool does before authorizing its use Implementation Guidelines While MCP itself cannot enforce these security principles at the protocol level, implementors SHOULD:
- Không xác minh được / lưu ý: Đoạn trích (sửa ở vòng fix 1, dùng lại văn bản trang đã tải, không tải lại) kéo dài tới câu "MCP itself cannot enforce these security principles at the protocol level, implementors SHOULD:" nên các claim MCP nói rõ đó là nguyên tắc không tự cưỡng chế. Đây là phiên bản 2026-07-28 ("latest" tại thời điểm thu thập); đặc tả đổi theo phiên bản. Chưa kiểm xem triển khai host thực tế có tuân thủ không.

### doc_real_a2a
- URL: https://github.com/a2aproject/A2A
- Nhà xuất bản: GitHub (a2aproject)
- Tiêu đề: a2aproject/A2A: Agent2Agent (A2A) protocol (README)
- Tier: primary
- Ngày thu thập (retrievedAt): 2026-12-12T08:15:32.314Z
- Ngày đăng (publishedAt): trang không nêu (null)
- Dùng trong category: ai-agents, agent-economy
- Đã xác minh: đoạn trích dưới đây có trên trang (344 ký tự):
  > Preserve Opacity: Allow agents to collaborate without needing to share internal memory, proprietary logic, or specific tool implementations, enhancing security and protecting intellectual property. Key Features Standardized Communication: JSON-RPC 2.0 over HTTP(S). Agent Discovery: Via "Agent Cards" detailing capabilities and connection info.
- Không xác minh được / lưu ý: README repo; không có ngày. Chưa đọc đặc tả A2A đầy đủ. Đoạn trích ghép "Preserve Opacity" với "Key Features" liền kề trong văn bản trang (có tiêu đề xen giữa).

### doc_real_react
- URL: https://arxiv.org/abs/2210.03629
- Nhà xuất bản: arXiv (Yao et al.; ICLR 2023)
- Tiêu đề: ReAct: Synergizing Reasoning and Acting in Language Models
- Tier: primary
- Ngày thu thập (retrievedAt): 2026-12-12T08:15:34.606Z
- Ngày đăng (publishedAt): 2022-10-06T00:00:00.000Z
- Dùng trong category: ai-agents
- Đã xác minh: đoạn trích dưới đây có trên trang (393 ký tự):
  > we explore the use of LLMs to generate both reasoning traces and task-specific actions in an interleaved manner, allowing for greater synergy between the two: reasoning traces help the model induce, track, and update action plans as well as handle exceptions, while actions allow it to interface with external sources, such as knowledge bases or environments, to gather additional information.
- Không xác minh được / lưu ý: Chỉ đọc Abstract; ngày nộp 6/10/2022 lấy từ trang; "ICLR camera ready" được ghi ở phần Comments.

### doc_real_x402gh
- URL: https://github.com/coinbase/x402
- Nhà xuất bản: GitHub (Coinbase / x402 Foundation)
- Tiêu đề: coinbase/x402: A payments protocol for the internet. Built on HTTP. (README)
- Tier: primary
- Ngày thu thập (retrievedAt): 2026-12-12T08:16:58.950Z
- Ngày đăng (publishedAt): trang không nêu (null)
- Dùng trong category: ai-wallet
- Đã xác minh: đoạn trích dưới đây có trên trang (155 ký tự):
  > x402 is an open standard for internet native payments. It aims to support all networks (both crypto & fiat) and forms of value (stablecoins, tokens, fiat).
- Không xác minh được / lưu ý: README ghi repo đã chuyển sang x402 Foundation, coinbase/x402 chỉ còn là development fork. Chưa đọc đặc tả.

### doc_real_cdpx402
- URL: https://docs.cdp.coinbase.com/x402/welcome
- Nhà xuất bản: Coinbase Developer Platform
- Tiêu đề: x402 Overview - Coinbase Developer Documentation
- Tier: primary
- Ngày thu thập (retrievedAt): 2026-12-12T08:18:21.935Z
- Ngày đăng (publishedAt): trang không nêu (null)
- Dùng trong category: ai-wallet, agent-economy
- Đã xác minh: đoạn trích dưới đây có trên trang (394 ký tự):
  > With CDP, you can build x402 products without building crypto infrastructure. The CDP Facilitator verifies and settles payments. Sellers receive at any address they control — including CDP custodial wallets, Coinbase Business, Prime, or a self-custody wallet — and buyers can pay from a CDP wallet or another signer. CDP has processed more than 100 million x402 payments across Base and Solana.
- Không xác minh được / lưu ý: Con số "hơn 100 triệu thanh toán" là tự công bố của Coinbase CDP; KHÔNG xác minh được độc lập (giá trị, mục đích, trùng lặp). Trang là bản docs có thể đổi.

### doc_real_ap2
- URL: https://ap2-protocol.org/
- Nhà xuất bản: Google (AP2 project)
- Tiêu đề: AP2 - Agent Payments Protocol Documentation
- Tier: primary
- Ngày thu thập (retrievedAt): 2026-12-12T08:17:23.713Z
- Ngày đăng (publishedAt): trang không nêu (null)
- Dùng trong category: ai-wallet, agent-economy
- Đã xác minh: đoạn trích dưới đây có trên trang (406 ký tự):
  > This ambiguity creates a crisis of trust that could significantly limit adoption. Without a common protocol, we risk a fragmented ecosystem of proprietary payment solutions, which would be confusing for users, expensive for merchants, and difficult for financial institutions to manage. AP2 aims to create a common language for any compliant agent to transact securely with any compliant merchant globally.
- Không xác minh được / lưu ý: Trang chủ tài liệu AP2; không ghi ngày đăng cho nội dung đoạn trích. Chưa đọc các trang đặc tả chi tiết (đường dẫn /specification/ trả 404 khi thử).

### doc_real_acp
- URL: https://github.com/agentic-commerce-protocol/agentic-commerce-protocol
- Nhà xuất bản: GitHub (OpenAI / Stripe)
- Tiêu đề: Agentic Commerce Protocol (ACP) (README)
- Tier: primary
- Ngày thu thập (retrievedAt): 2026-12-12T08:17:04.569Z
- Ngày đăng (publishedAt): trang không nêu (null)
- Dùng trong category: ai-wallet
- Đã xác minh: đoạn trích dưới đây có trên trang (230 ký tự):
  > The Agentic Commerce Protocol (ACP) is an interaction model and open standard for connecting buyers, their AI agents, and businesses to complete purchases seamlessly. The specification is currently maintained by OpenAI and Stripe.
- Không xác minh được / lưu ý: README repo; không có ngày. Chưa đọc OpenAPI/JSON Schema.

### doc_real_stripe
- URL: https://docs.stripe.com/agentic-commerce
- Nhà xuất bản: Stripe
- Tiêu đề: Agentic commerce | Stripe Documentation
- Tier: primary
- Ngày thu thập (retrievedAt): 2026-12-12T08:17:07.948Z
- Ngày đăng (publishedAt): trang không nêu (null)
- Dùng trong category: ai-wallet
- Đã xác minh: đoạn trích dưới đây có trên trang (299 ký tự):
  > Agentic commerce lets AI agents transact for the people they serve. Buyers can browse products, get recommendations, and complete purchases without leaving the conversation. Agents can pay with a customer-controlled wallet and retrieve financial insights from the accounts customers choose to share.
- Không xác minh được / lưu ý: Trang docs; không ghi ngày; trạng thái ra mắt và quốc gia hỗ trợ khác nhau theo từng tích hợp (trang tự nêu).

### doc_real_x402org
- URL: https://x402.org/
- Nhà xuất bản: x402 Foundation
- Tiêu đề: x402
- Tier: primary
- Ngày thu thập (retrievedAt): 2026-12-12T08:16:56.035Z
- Ngày đăng (publishedAt): trang không nêu (null)
- Dùng trong category: agent-economy
- Đã xác minh: đoạn trích dưới đây có trên trang (288 ký tự):
  > x402 is an open, neutral standard for internet-native payments. It absolves the Internet’s original sin by natively making payments possible between clients and servers, creating win-win economies that empower agentic payments at scale. x402 exists to build a more free and fair internet.
- Không xác minh được / lưu ý: Trang giới thiệu của x402 Foundation; văn phong sứ mệnh/định vị, không phải dữ kiện đo được.

### doc_real_visa
- URL: https://www.visa.com/en-us/solutions/intelligent-commerce (canonical: https://visa.com/en-us/solutions/intelligent-commerce)
- Nhà xuất bản: Visa
- Tiêu đề: Enabling AI agents to buy securely and seamlessly | Visa
- Tier: primary
- Ngày thu thập (retrievedAt): 2026-12-12T08:17:11.058Z
- Ngày đăng (publishedAt): trang không nêu (null)
- Dùng trong category: agent-economy
- Đã xác minh: đoạn trích dưới đây có trên trang (139 ký tự):
  > As agentic commerce unfolds, the industry faces growing confusion, with unclear rules, fragmented approaches and no obvious place to begin.
- Không xác minh được / lưu ý: Trang marketing của Visa; không ghi ngày. Câu về "nhầm lẫn" là một thẻ nội dung trên trang. Phát biểu của bên bán giải pháp.

### doc_real_bcg
- URL: https://stripe.com/sessions/2026/the-agentic-shift-new
- Nhà xuất bản: Stripe Sessions (trình bày của BCG)
- Tiêu đề: The agentic shift: New research from BCG (Stripe Sessions 2026, bản chép lời phiên trình bày)
- Tier: secondary
- Ngày thu thập (retrievedAt): 2026-12-12T08:20:00.529Z
- Ngày đăng (publishedAt): trang không nêu (null)
- Dùng trong category: agent-economy
- Đã xác minh: đoạn trích dưới đây có trên trang (155 ký tự):
  > Based on our consumer research, we estimate that 55% of all US ecommerce could be agent-assisted, and 18% will actually be autonomous agents in the future.
- Không xác minh được / lưu ý: Bản chép lời (transcript) bài trình bày của BCG tại Stripe Sessions 2026, đăng trên trang của Stripe (bên có lợi ích). Là lời nói, chưa đối chiếu với báo cáo gốc của BCG; số liệu 55% và 18% là ước tính/dự báo của người trình bày. Tier secondary.

### doc_real_aiindex25
- URL: https://hai.stanford.edu/ai-index/2025-ai-index-report
- Nhà xuất bản: Stanford HAI
- Tiêu đề: The 2025 AI Index Report
- Tier: primary
- Ngày thu thập (retrievedAt): 2026-12-12T08:16:10.279Z
- Ngày đăng (publishedAt): trang không nêu (null)
- Dùng trong category: ai-business
- Đã xác minh: đoạn trích dưới đây có trên trang (116 ký tự):
  > AI business usage is also accelerating: 78% of organizations reported using AI in 2024, up from 55% the year before.
- Không xác minh được / lưu ý: Trang không ghi ngày đăng. Chỉ dùng như số liệu tham chiếu năm 2024.

### doc_real_eurostat
- URL: https://ec.europa.eu/eurostat/statistics-explained/index.php?title=Use_of_artificial_intelligence_in_enterprises
- Nhà xuất bản: Eurostat
- Tiêu đề: Use of artificial intelligence in enterprises - Statistics Explained
- Tier: primary
- Ngày thu thập (retrievedAt): 2026-12-12T08:19:08.266Z
- Ngày đăng (publishedAt): trang không nêu (null)
- Dùng trong category: ai-business
- Đã xác minh: đoạn trích dưới đây có trên trang (279 ký tự):
  > In 2025, 19.95% of enterprises in the EU, with 10 or more employees and self-employed persons, used at least one of the following AI: technologies analysing written language (text mining) technologies converting spoken language into a machine-readable format (speech recognition)
- Không xác minh được / lưu ý: Trang Statistics Explained ghi "Data extracted in December 2025". Chỉ đọc văn bản trang (vòng fix 1: đoạn trích đổi sang câu nêu phạm vi "10 or more employees"; claim 55.03% doanh nghiệp lớn và ngành ICT đã bỏ); chưa tải bộ dữ liệu gốc.

### doc_real_econindex
- URL: https://www.anthropic.com/research/anthropic-economic-index-january-2026-report (canonical: https://anthropic.com/research/anthropic-economic-index-january-2026-report)
- Nhà xuất bản: Anthropic
- Tiêu đề: Economic Index report: Economic primitives
- Tier: primary
- Ngày thu thập (retrievedAt): 2026-12-12T08:18:51.412Z
- Ngày đăng (publishedAt): 2026-01-15T00:00:00.000Z
- Dùng trong category: ai-business
- Đã xác minh: đoạn trích dưới đây có trên trang (402 ký tự):
  > In our previous report we noted that automated use had risen to exceed augmented use on Claude.ai, perhaps capturing both improving capabilities and greater familiarity among users with LLMs. Data from November 2025 points to a broad-based shift back toward augmented use on Claude.ai: The share of conversations classified as augmented jumped 5pp to 52% and the share deemed automated fell 4pp to 45%.
- Không xác minh được / lưu ý: Ngày đăng 15/1/2026 lấy từ trang ("Published Jan 15, 2026"). Đây là dữ liệu sử dụng của chính Claude.ai (bên cung cấp), không đại diện thị trường.

### doc_real_vnlaw
- URL: https://en.baochinhphu.vn/first-ever-law-on-artificial-intelligence-approved-111251211093619398.htm
- Nhà xuất bản: Vietnam Government News (baochinhphu.vn)
- Tiêu đề: First-ever Law on Artificial Intelligence approved
- Tier: primary
- Ngày thu thập (retrievedAt): 2026-12-12T08:19:14.264Z
- Ngày đăng (publishedAt): 2025-12-11T00:00:00.000Z
- Dùng trong category: ai-business
- Đã xác minh: đoạn trích dưới đây có trên trang (476 ký tự):
  > The State will invest in building a national AI computing center and a controlled open-data system, which are expected to reduce computing costs, remove market entry barriers, and foster a more competitive and transparent AI ecosystem. The law regulates AI development, such as establishing the national AI development fund, implementing an AI Voucher mechanism to support businesses in adopting AI, and setting up a controlled experimental sandbox for sensitive AI solutions.
- Không xác minh được / lưu ý: Ngày 11/12/2025 lấy từ trang. Là tin của Cổng thông tin Chính phủ về nội dung luật; CHƯA đối chiếu với văn bản luật chính thức; ngày hiệu lực thực tế chưa xác minh bằng văn bản.

## Nguồn đã thử nhưng KHÔNG dùng

- McKinsey, "The agentic commerce opportunity" và McKinsey State of AI: kết nối thất bại (HTTP 000, hai lần thử). Không dùng. Các con số dự báo của McKinsey chỉ thấy qua đoạn tóm tắt kết quả tìm kiếm, CHƯA mở trang, nên KHÔNG đưa vào claim nào.
- Mastercard Agent Pay: máy chủ trả HTTP 403 cho truy cập tự động; không vượt rào chặn. Chưa có thông tin Mastercard trong bộ mẫu.
- BCG "Agentic Commerce" (PDF, tải được 200 OK) và Census BTOS (403) và OECD (403): PDF không đọc được vì môi trường không có công cụ trích văn bản (không cài thêm phụ thuộc); Census/OECD bị chặn. Không dùng.
- Baker McKenzie (Vietnam AI law): HTTP 429 (checkpoint). Không dùng.
- Mọi con số chỉ xuất hiện trong kết quả WebSearch (ví dụ tỷ lệ phiếu thông qua Luật AI Việt Nam, ngày hiệu lực 1/3/2026 theo các trang luật, số liệu Anthropic Economic Index tháng 9/2025, ước tính BCG 81%/$1.3 nghìn tỷ) CHƯA được mở trực tiếp để đối chiếu và KHÔNG được đưa vào claim.
- Trang Anthropic Economic Index chính (anthropic.com/economic-index) chỉ trả khung JavaScript, không có nội dung; dùng báo cáo tháng 1/2026 thay thế.

## Chưa xác minh (tổng hợp)

- Hiệu quả của GEO cho website bất kỳ trên sản phẩm tìm kiếm thật (bài báo chỉ thử 200 mẫu trên Perplexity, nạp nguồn bằng file); hành vi thực tế của các crawler (OpenAI, Perplexity, Google) trên log máy chủ.
- Mọi con số tự công bố của nhà cung cấp (Coinbase CDP "hơn 100 triệu thanh toán x402", Meta/DeepSeek về mô hình của họ, Anthropic về Claude.ai).
- Có hay chưa một thị trường B2A/kinh tế agent đã thành hình: không có nguồn độc lập (xem báo cáo agent-economy: chỉ hypothesis/opinion/prediction/inference và công bố công ty).
- Thống kê áp dụng AI của doanh nghiệp Việt Nam; văn bản luật AI chính thức, ngày hiệu lực và nghị định hướng dẫn.
- Định nghĩa "organizational adoption" 88% của AI Index 2026.
- Ngày đăng của nhiều trang tài liệu (trang không nêu): để null thay vì đoán.

## Kịch bản mẫu

Bốn script (một mỗi series) khởi đầu từ bản nháp của `generateIdeas`/`generateScript` với provider **offline** (LLM chưa đăng nhập; kết quả máy móc, xem lệnh trong báo cáo Task 15), sau đó được viết lại tay thành tiếng Việt tự nhiên. Số liệu trong script chỉ lấy từ claim được trích; `checkScript` không có lỗi và không có cảnh báo tại thời điểm lưu. Trạng thái `draft`, không có dấu duyệt.
