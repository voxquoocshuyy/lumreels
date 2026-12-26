# Hệ sinh thái AI cuối 2026: ai làm ra mô hình, compute tăng nhanh và chuẩn mở MCP

## Research question

Bức tranh hệ sinh thái AI (mô hình, compute, chuẩn mở) hiện nay dựa trên những số liệu và tài liệu nào có thể kiểm chứng, và đâu là phần còn là suy luận?

## Executive summary

Bản mẫu này chỉ gom những gì các nguồn mở được tại thời điểm thu thập tự nêu về hệ sinh thái AI: ai làm ra mô hình, tốc độ tăng compute và việc chuẩn mở như MCP được giới thiệu ra sao. Phần lớn là số liệu của báo cáo độc lập (AI Index, Epoch AI) và công bố của chính nhà phát triển mô hình; phần suy luận được gắn nhãn riêng.

## Background and context

Các mô hình ngôn ngữ lớn và agent đang phát triển nhanh; báo cáo này không cố bao quát toàn bộ thị trường mà chỉ dùng một số nguồn có thể mở và đọc trực tiếp.

- [OPINION / Ý kiến] Epoch AI nhận định tiến bộ của AI bị chi phối bởi quy mô (compute, điện năng, dữ liệu); đây là diễn giải của tổ chức này, không phải một phép đo. [2] (độ tin cậy: medium)

## Verified developments

- [INDEPENDENT RESEARCH / Nghiên cứu độc lập] Theo AI Index 2026 của Stanford HAI, ngành công nghiệp (industry) tạo ra hơn 90% mô hình frontier đáng chú ý trong năm 2025. [1] (độ tin cậy: medium)
- [INDEPENDENT RESEARCH / Nghiên cứu độc lập] AI Index 2026 ghi nhận điểm trên benchmark SWE-bench Verified tăng từ 60% lên gần 100% trong một năm; đây là số liệu benchmark, chưa đồng nghĩa với năng lực ngoài thực tế. [1] (độ tin cậy: medium)
- [INDEPENDENT RESEARCH / Nghiên cứu độc lập] Epoch AI ghi nhận compute dùng để huấn luyện các mô hình ngôn ngữ frontier tăng 5× mỗi năm kể từ 2020. [2] (độ tin cậy: medium)

## Technologies and protocols

- [COMPANY ANNOUNCEMENT / Công bố của công ty] Nhóm DeepSeek báo cáo trong paper DeepSeek-R1 rằng khả năng suy luận của LLM có thể được khuyến khích bằng reinforcement learning thuần tuý, không cần quỹ đạo suy luận do người gán nhãn (tự công bố của nhà phát triển). [3] (độ tin cậy: medium)
- [COMPANY ANNOUNCEMENT / Công bố của công ty] Anthropic mô tả Model Context Protocol (MCP) là chuẩn mở để nhà phát triển dựng kết nối hai chiều, an toàn giữa nguồn dữ liệu và công cụ AI. [5] (độ tin cậy: medium)

## Key companies and market players

- [COMPANY ANNOUNCEMENT / Công bố của công ty] Meta công bố mô hình lớn nhất của Llama 3 là Transformer dày (dense) 405B tham số, cửa sổ ngữ cảnh tới 128K token, và cho rằng chất lượng tương đương các mô hình hàng đầu như GPT-4 trên nhiều tác vụ (đánh giá do chính Meta thực hiện). [4] (độ tin cậy: medium)

## Real-world use cases

Chưa xác minh: bộ nguồn mẫu không có tài liệu mô tả triển khai thực tế có số liệu độc lập.

## Business opportunities

Chưa xác minh: chưa có nguồn trong bộ này về doanh thu hay mô hình kinh doanh cụ thể của hệ sinh thái mô hình.

## Technical opportunities

Các paper và blog kỹ thuật đã dẫn (DeepSeek-R1, Llama 3, MCP) là điểm xuất phát để đọc sâu; báo cáo này không đánh giá chất lượng kỹ thuật độc lập.

## Risks and limitations

- [INFERENCE / Suy luận] Suy luận của người soạn mẫu: số liệu của AI Index (ngành công nghiệp làm ra đa số mô hình đáng chú ý) và của Epoch (compute huấn luyện tăng rất nhanh) cùng gợi ý năng lực frontier đang tập trung ở số ít tổ chức đủ nguồn lực; bộ nguồn này chưa có dữ liệu trực tiếp về mức độ tập trung nên chưa kiểm chứng được. (độ tin cậy: low)
- [HYPOTHESIS / Giả thuyết] Giả thuyết: đà tăng compute nhanh như trên khó kéo dài vô hạn vì giới hạn về điện năng, chip và dữ liệu; chưa có nguồn trong bộ này kiểm định giả thuyết đó. (độ tin cậy: low)

## Vietnam market relevance

Chưa xác minh: không có nguồn về thị trường Việt Nam trong báo cáo này (xem báo cáo ai-business cho khung pháp lý).

## Short-term outlook (1-3 months)

_Chưa có dữ liệu_

## Medium-term outlook (6-12 months)

- [PREDICTION / Dự đoán] Dự báo (độ tin cậy thấp): chuẩn mở kết nối AI với công cụ/dữ liệu như MCP có thể tiếp tục được tích hợp thêm vào các công cụ phát triển trong 6-12 tháng tới; bộ nguồn này chưa đo được mức độ áp dụng thực tế. (độ tin cậy: low)

## Long-term outlook (1-3 years)

Chưa xác minh: không đưa dự báo dài hạn vì bộ nguồn không đủ cơ sở.

## Sources and citations

[1] The 2026 AI Index Report — https://hai.stanford.edu/ai-index/2026-ai-index-report
    - Nhà xuất bản: Stanford HAI
    - Ngày đăng: không rõ
    - Ngày thu thập: 2026-12-12T08:16:16.705Z
[2] Trends in AI — https://epoch.ai/trends
    - Nhà xuất bản: Epoch AI
    - Ngày đăng: không rõ
    - Ngày thu thập: 2026-12-12T08:16:34.361Z
[3] DeepSeek-R1: Incentivizing Reasoning Capability in LLMs via Reinforcement Learning — https://arxiv.org/abs/2501.12948
    - Nhà xuất bản: arXiv (DeepSeek-AI)
    - Ngày đăng: 2025-01-22T00:00:00.000Z
    - Ngày thu thập: 2026-12-12T08:16:07.923Z
[4] The Llama 3 Herd of Models — https://arxiv.org/abs/2407.21783
    - Nhà xuất bản: arXiv (Meta)
    - Ngày đăng: 2024-07-31T00:00:00.000Z
    - Ngày thu thập: 2026-12-12T08:16:05.677Z
[5] Introducing the Model Context Protocol — https://www.anthropic.com/news/model-context-protocol
    - Nhà xuất bản: Anthropic
    - Ngày đăng: 2024-11-25T00:00:00.000Z
    - Ngày thu thập: 2026-12-12T08:15:01.472Z

## Unresolved questions

Chưa xác minh độc lập các kết quả tự công bố của DeepSeek và Meta (chỉ xác nhận rằng tài liệu nguồn có viết như vậy).

Chưa rõ định nghĩa "đáng chú ý" (notable) và cách đo trong AI Index; chưa đọc phương pháp luận đầy đủ.

Chưa có dữ liệu mức độ áp dụng MCP ngoài mô tả của Anthropic.

## Last updated

2026-12-12T08:36:30.979Z
