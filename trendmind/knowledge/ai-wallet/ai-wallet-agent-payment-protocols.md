# Ví và thanh toán cho AI agent: x402, AP2, ACP và Stripe

## Research question

Những giao thức/sản phẩm thanh toán cho agent nào thực sự có tài liệu công khai, chúng tự mô tả ra sao, và điều gì chưa được kiểm chứng độc lập?

## Executive summary

x402, AP2, ACP và tài liệu Stripe đều tự mô tả là giao thức/sản phẩm cho thanh toán liên quan tới agent. Bộ nguồn chỉ gồm tài liệu tự công bố của nhà cung cấp; đây là lĩnh vực non, nên mọi nhận định về quy mô hay áp dụng đều là giả thuyết cho tới khi có nguồn độc lập.

## Background and context

Hệ thống thanh toán hiện tại giả định một con người bấm mua; các tài liệu nguồn cho rằng việc agent tự khởi tạo thanh toán đặt ra câu hỏi về uỷ quyền và trách nhiệm.

## Verified developments

Chưa có dữ kiện nào được kiểm chứng độc lập trong bộ nguồn mẫu cho chủ đề này. Các công bố của nhà cung cấp nằm ở mục công ty/công nghệ; suy luận và giả thuyết nằm ở mục rủi ro/cơ hội, mỗi claim đều có nhãn loại.

## Technologies and protocols

- [COMPANY ANNOUNCEMENT / Công bố của công ty] README của x402 mô tả x402 là chuẩn mở cho thanh toán internet-native, nhắm hỗ trợ mọi mạng (crypto và fiat) và nhiều dạng giá trị (stablecoin, token, fiat). [1] (độ tin cậy: medium)
- [COMPANY ANNOUNCEMENT / Công bố của công ty] AP2 tự đặt mục tiêu tạo một ngôn ngữ chung để bất kỳ agent tuân thủ nào có thể giao dịch an toàn với bất kỳ merchant tuân thủ nào trên toàn cầu. [3] (độ tin cậy: medium)
- [COMPANY ANNOUNCEMENT / Công bố của công ty] README của ACP mô tả ACP là mô hình tương tác và chuẩn mở kết nối người mua, AI agent của họ và doanh nghiệp để hoàn tất mua hàng; đặc tả hiện do OpenAI và Stripe duy trì. [4] (độ tin cậy: medium)
- [INFERENCE / Suy luận] Suy luận: các giao thức trên nhắm các lớp khác nhau — x402 gắn thanh toán vào HTTP request, ACP mô tả luồng mua hàng giữa người mua, agent và doanh nghiệp, AP2 hướng tới một ngôn ngữ chung để agent giao dịch an toàn với merchant; chưa rõ chúng cạnh tranh hay bổ trợ nhau. (độ tin cậy: low)

## Key companies and market players

- [COMPANY ANNOUNCEMENT / Công bố của công ty] Coinbase Developer Platform tự công bố đã xử lý hơn 100 triệu thanh toán x402 trên Base và Solana; đây là số liệu do nhà cung cấp tự nêu, không cho biết giá trị giao dịch, ai thanh toán hay mục đích, và chưa được kiểm chứng độc lập. [2] (độ tin cậy: low)
- [COMPANY ANNOUNCEMENT / Công bố của công ty] Tài liệu AP2 (Google) nêu rằng nếu không có giao thức chung, hệ sinh thái các giải pháp thanh toán độc quyền có nguy cơ bị phân mảnh. [3] (độ tin cậy: medium)
- [COMPANY ANNOUNCEMENT / Công bố của công ty] Tài liệu Stripe mô tả agentic commerce là việc để AI agent giao dịch thay người dùng, và nói agent có thể thanh toán bằng ví do khách hàng kiểm soát. [5] (độ tin cậy: medium)

## Real-world use cases

Chưa xác minh: chưa có nguồn độc lập về giao dịch thật; số liệu duy nhất trong bộ này là con số tự công bố của một nhà cung cấp.

## Business opportunities

Chưa xác minh: bộ nguồn không có số liệu doanh thu hay chi phí cho merchant.

- [HYPOTHESIS / Giả thuyết] Giả thuyết: khi còn nhiều chuẩn song song, người bán có thể phải hỗ trợ nhiều giao thức trong giai đoạn đầu; bộ nguồn chưa có dữ liệu về chi phí tích hợp hay mức áp dụng của merchant (chưa xác minh). (độ tin cậy: low)

## Technical opportunities

Các tài liệu này đều công khai mô tả kỹ thuật (README, tài liệu giao thức), là điểm xuất phát để đọc đặc tả trước khi đánh giá.

## Risks and limitations

- [OPINION / Ý kiến] Tài liệu AP2 cho rằng sự mơ hồ khi agent tự khởi tạo thanh toán tạo ra khủng hoảng niềm tin có thể hạn chế đáng kể việc áp dụng; đây là nhận định của chính nhà phát triển giao thức. [3] (độ tin cậy: medium)
- [HYPOTHESIS / Giả thuyết] Giả thuyết: ví do khách hàng kiểm soát cùng cơ chế uỷ quyền có giới hạn có thể là điều kiện để người dùng sẵn sàng cho agent chi tiêu; chưa có dữ liệu hành vi người dùng trong bộ nguồn để kiểm chứng. (độ tin cậy: low)

## Vietnam market relevance

Chưa xác minh: không có nguồn về thanh toán cho agent tại Việt Nam, kể cả quy định về stablecoin hay ví.

## Short-term outlook (1-3 months)

Chưa xác minh: không đưa dự báo ngắn hạn.

## Medium-term outlook (6-12 months)

- [PREDICTION / Dự đoán] Dự báo (độ tin cậy thấp): số lượng chuẩn thanh toán cho agent có thể thu hẹp hoặc hợp nhất trong 6-12 tháng tới; chưa có bằng chứng, chỉ là kỳ vọng từ việc các tài liệu đều nhấn mạnh tính tương thích. (độ tin cậy: low)

## Long-term outlook (1-3 years)

Chưa xác minh: không đưa dự báo dài hạn.

## Sources and citations

[1] coinbase/x402: A payments protocol for the internet. Built on HTTP. (README) — https://github.com/coinbase/x402
    - Nhà xuất bản: GitHub (Coinbase / x402 Foundation)
    - Ngày đăng: không rõ
    - Ngày thu thập: 2026-12-12T08:16:58.950Z
[2] x402 Overview - Coinbase Developer Documentation — https://docs.cdp.coinbase.com/x402/welcome
    - Nhà xuất bản: Coinbase Developer Platform
    - Ngày đăng: không rõ
    - Ngày thu thập: 2026-12-12T08:18:21.935Z
[3] AP2 - Agent Payments Protocol Documentation — https://ap2-protocol.org/
    - Nhà xuất bản: Google (AP2 project)
    - Ngày đăng: không rõ
    - Ngày thu thập: 2026-12-12T08:17:23.713Z
[4] Agentic Commerce Protocol (ACP) (README) — https://github.com/agentic-commerce-protocol/agentic-commerce-protocol
    - Nhà xuất bản: GitHub (OpenAI / Stripe)
    - Ngày đăng: không rõ
    - Ngày thu thập: 2026-12-12T08:17:04.569Z
[5] Agentic commerce | Stripe Documentation — https://docs.stripe.com/agentic-commerce
    - Nhà xuất bản: Stripe
    - Ngày đăng: không rõ
    - Ngày thu thập: 2026-12-12T08:17:07.948Z

## Unresolved questions

Chưa xác minh độc lập con số thanh toán x402 do nhà cung cấp tự nêu (giá trị, người trả tiền, mục đích).

Chưa đọc đặc tả chi tiết của AP2 và ACP; mới đọc phần mô tả đầu trang/README.

Chưa lấy được trang Mastercard Agent Pay (máy chủ trả mã 403 cho truy cập tự động; không vượt rào chặn) nên chưa đưa vào.

Chưa rõ quan hệ cạnh tranh hay bổ trợ giữa các giao thức; chưa có nguồn độc lập so sánh.

## Last updated

2026-12-12T08:36:30.979Z
