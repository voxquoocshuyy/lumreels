# AI agents: khuyến nghị xây dựng, giao thức MCP/A2A và các giới hạn đã được nêu

## Research question

Các tài liệu gốc (blog kỹ thuật, đặc tả, paper) nói gì về cách xây agent, giao thức kết nối công cụ/agent và rủi ro an toàn?

## Executive summary

Các tài liệu gốc cùng khuyên giữ hệ thống đơn giản, kiểm soát bằng bước xác nhận của người dùng, và coi mô tả công cụ là không đáng tin. MCP (kết nối công cụ/dữ liệu) và A2A (kết nối agent) là hai giao thức mở khác lớp. Mọi phát biểu về hiệu quả hay mức áp dụng đều cần nguồn độc lập mà bộ này chưa có.

## Background and context

Bài của Anthropic về xây agent có ghi chú rằng nhiều công cụ được mô tả trong bài đã thay đổi kể từ khi bài được đăng; vì vậy cần đối chiếu lại tài liệu hiện hành khi áp dụng.

## Verified developments

- [INDEPENDENT RESEARCH / Nghiên cứu độc lập] Nghiên cứu ReAct (Yao và cộng sự, ICLR 2023) đề xuất cho LLM sinh xen kẽ cả reasoning traces và hành động theo tác vụ, để suy luận giúp lập và cập nhật kế hoạch còn hành động lấy thông tin từ nguồn ngoài. [5] (độ tin cậy: medium)

## Technologies and protocols

- [VERIFIED FACT / Sự thật đã kiểm chứng] Đặc tả MCP (phiên bản 2026-07-28) nêu nguyên tắc rằng host phải có sự đồng ý rõ ràng của người dùng trước khi gọi bất kỳ tool nào (nguyên tắc bảo mật; đặc tả nói MCP không tự cưỡng chế ở mức giao thức). [2] (độ tin cậy: high)
- [VERIFIED FACT / Sự thật đã kiểm chứng] Đặc tả MCP nêu nguyên tắc rằng mô tả hành vi của tool (ví dụ annotations) nên được coi là không đáng tin, trừ khi lấy từ server đáng tin (nguyên tắc bảo mật; đặc tả nói MCP không tự cưỡng chế ở mức giao thức). [2] (độ tin cậy: medium)
- [COMPANY ANNOUNCEMENT / Công bố của công ty] README của dự án A2A nêu giao thức dùng JSON-RPC 2.0 qua HTTP(S) và dùng Agent Cards để khám phá năng lực và thông tin kết nối của agent. [3] (độ tin cậy: medium)
- [COMPANY ANNOUNCEMENT / Công bố của công ty] Dự án A2A tuyên bố cho phép các agent cộng tác mà không phải chia sẻ bộ nhớ nội bộ, logic độc quyền hay cách triển khai công cụ cụ thể. [3] (độ tin cậy: medium)
- [COMPANY ANNOUNCEMENT / Công bố của công ty] Anthropic mô tả kiến trúc MCP: nhà phát triển có thể mở dữ liệu qua MCP server hoặc dựng ứng dụng AI (MCP client) kết nối tới các server đó. [4] (độ tin cậy: medium)
- [INFERENCE / Suy luận] Suy luận: MCP và A2A nhắm hai lớp khác nhau — MCP nối ứng dụng AI với dữ liệu/công cụ, A2A nối agent với agent — nên có vẻ bổ trợ chứ không thay thế nhau; cần đọc đặc tả để xác nhận ranh giới. (độ tin cậy: medium)

## Key companies and market players

Anthropic (MCP), Google và cộng đồng A2A là các bên đứng sau các giao thức được trích; không có dữ liệu thị phần.

## Real-world use cases

Chưa xác minh: bộ nguồn không có số liệu độc lập về agent đang chạy trong sản xuất.

## Business opportunities

Chưa xác minh: không có nguồn về mô hình doanh thu agent trong báo cáo này.

## Technical opportunities

Mẫu xen kẽ suy luận và hành động (ReAct), tách tool server (MCP) và giao tiếp agent-agent (A2A) là các hướng kỹ thuật có tài liệu công khai để thử nghiệm.

- [OPINION / Ý kiến] Anthropic khuyến nghị tìm giải pháp đơn giản nhất có thể và chỉ tăng độ phức tạp khi cần; điều đó có thể nghĩa là không xây hệ agentic. [1] (độ tin cậy: medium)

## Risks and limitations

- [OPINION / Ý kiến] Anthropic nhận định hệ agentic thường đánh đổi độ trễ và chi phí để có hiệu năng tác vụ tốt hơn, nên cần cân nhắc khi nào đánh đổi này hợp lý. [1] (độ tin cậy: medium)
- [HYPOTHESIS / Giả thuyết] Giả thuyết: khi agent kết nối nhiều MCP server của bên thứ ba, mô tả tool độc hại có thể là một đường tấn công thực tế; việc đặc tả coi mô tả tool là không đáng tin gợi ý các tác giả đặc tả quan tâm tới rủi ro này, nhưng bộ nguồn không có dữ liệu sự cố để kiểm chứng. (độ tin cậy: low)

## Vietnam market relevance

Chưa xác minh: không có nguồn về việc áp dụng agent tại Việt Nam.

## Short-term outlook (1-3 months)

- [PREDICTION / Dự đoán] Dự báo (độ tin cậy thấp): trong vài tháng tới các đội phát triển có thể vẫn ưu tiên workflow có kiểm soát và bước xác nhận của người dùng cho tác vụ rủi ro, nhất quán với khuyến nghị đơn giản hoá của Anthropic và yêu cầu consent của MCP. (độ tin cậy: low)

## Medium-term outlook (6-12 months)

Chưa xác minh: không đưa dự báo trung hạn ngoài các claim đã gắn nhãn.

## Long-term outlook (1-3 years)

Chưa xác minh: không đưa dự báo dài hạn.

## Sources and citations

[1] Building effective AI agents — https://www.anthropic.com/research/building-effective-agents
    - Nhà xuất bản: Anthropic
    - Ngày đăng: 2024-12-19T00:00:00.000Z
    - Ngày thu thập: 2026-12-12T08:15:04.389Z
[2] Specification - Model Context Protocol (version 2026-07-28) — https://modelcontextprotocol.io/specification/2026-07-28
    - Nhà xuất bản: Model Context Protocol
    - Ngày đăng: không rõ
    - Ngày thu thập: 2026-12-12T08:15:37.218Z
[3] a2aproject/A2A: Agent2Agent (A2A) protocol (README) — https://github.com/a2aproject/A2A
    - Nhà xuất bản: GitHub (a2aproject)
    - Ngày đăng: không rõ
    - Ngày thu thập: 2026-12-12T08:15:32.314Z
[4] Introducing the Model Context Protocol — https://www.anthropic.com/news/model-context-protocol
    - Nhà xuất bản: Anthropic
    - Ngày đăng: 2024-11-25T00:00:00.000Z
    - Ngày thu thập: 2026-12-12T08:15:01.472Z
[5] ReAct: Synergizing Reasoning and Acting in Language Models — https://arxiv.org/abs/2210.03629
    - Nhà xuất bản: arXiv (Yao et al.; ICLR 2023)
    - Ngày đăng: 2022-10-06T00:00:00.000Z
    - Ngày thu thập: 2026-12-12T08:15:34.606Z

## Unresolved questions

Chưa kiểm hành vi thực tế của host MCP có tuân thủ yêu cầu consent hay không (chỉ xác nhận đặc tả viết vậy).

Chưa rõ ranh giới và khả năng tương tác giữa MCP và A2A khi dùng cùng nhau; chưa đọc đặc tả A2A đầy đủ.

Chưa có dữ liệu sự cố bảo mật thực tế liên quan tới mô tả tool.

## Last updated

2026-12-12T08:36:30.979Z
