# SEO và GEO cho công cụ trả lời AI: Google, OpenAI, Perplexity và nghiên cứu GEO nói gì

## Research question

Các nhà cung cấp công cụ tìm kiếm/trả lời AI công bố gì về crawler và tối ưu hiển thị, và nghiên cứu độc lập về GEO cho thấy gì?

## Executive summary

Hai góc nhìn cùng tồn tại: Google nói tối ưu cho tìm kiếm AI vẫn là SEO, trong khi nghiên cứu GEO xem đây là bài toán tối ưu riêng và đo được trên benchmark. OpenAI, Perplexity và Google đều công bố crawler với mục đích khác nhau. Bài báo GEO có thử thêm trên Perplexity, nhưng ở quy mô nhỏ.

## Background and context

Công cụ trả lời AI tổng hợp thông tin từ nhiều nguồn web nên chủ website quan tâm tới việc nội dung được dẫn lại; các thuật ngữ AEO/GEO xuất hiện để chỉ nỗ lực này.

## Verified developments

- [INDEPENDENT RESEARCH / Nghiên cứu độc lập] Bài báo GEO (Aggarwal và cộng sự, KDD 2024) báo cáo các chiến lược GEO có thể tăng mức hiển thị trong câu trả lời của generative engine tới 40% trên benchmark GEO-bench do chính nhóm tác giả xây dựng. [2] (độ tin cậy: medium)
- [INDEPENDENT RESEARCH / Nghiên cứu độc lập] Cũng bài báo GEO cho biết hiệu quả của các chiến lược này khác nhau theo lĩnh vực, nên cần phương pháp tối ưu riêng cho từng lĩnh vực. [2] (độ tin cậy: medium)
- [INDEPENDENT RESEARCH / Nghiên cứu độc lập] Trong bài báo GEO, ba cách tốt nhất (thêm nguồn, thêm trích dẫn, thêm số liệu) tăng tương đối 30-40% trên thước đo Position-Adjusted Word Count của GEO-bench; nhồi từ khóa không hiệu quả. [7] (độ tin cậy: medium)
- [INDEPENDENT RESEARCH / Nghiên cứu độc lập] Nhóm tác giả bài báo GEO có thử thêm trên Perplexity.ai, một sản phẩm thật, nhưng chỉ với 200 mẫu. [7] (độ tin cậy: medium)

## Technologies and protocols

- [COMPANY ANNOUNCEMENT / Công bố của công ty] Google cho biết từ góc nhìn của Google Search, tối ưu cho tìm kiếm generative AI chính là tối ưu cho trải nghiệm tìm kiếm, tức vẫn là SEO. [1] (độ tin cậy: medium)
- [COMPANY ANNOUNCEMENT / Công bố của công ty] Google mô tả AEO (answer engine optimization) và GEO (generative engine optimization) là các thuật ngữ chỉ công việc tập trung cải thiện mức hiển thị trong trải nghiệm tìm kiếm AI. [1] (độ tin cậy: medium)
- [COMPANY ANNOUNCEMENT / Công bố của công ty] OpenAI cho biết site chặn OAI-SearchBot sẽ không được hiển thị trong câu trả lời tìm kiếm của ChatGPT, nhưng vẫn có thể xuất hiện dưới dạng liên kết điều hướng. [3] (độ tin cậy: medium)
- [COMPANY ANNOUNCEMENT / Công bố của công ty] Perplexity cho biết PerplexityBot dùng để hiển thị và liên kết website trong kết quả tìm kiếm của Perplexity, và không dùng để thu thập nội dung huấn luyện mô hình nền tảng AI. [4] (độ tin cậy: medium)
- [COMPANY ANNOUNCEMENT / Công bố của công ty] Google cho biết Google-Extended không có chuỗi user agent HTTP riêng; việc thu thập dùng các user agent Google hiện có và token robots.txt chỉ có vai trò kiểm soát. [5] (độ tin cậy: medium)
- [INFERENCE / Suy luận] Suy luận: tài liệu của OpenAI và Perplexity tách crawler phục vụ tìm kiếm/hiển thị khỏi việc huấn luyện mô hình, nên chủ website có thể cấu hình robots.txt theo mục đích; với Google, nguồn chỉ cho thấy Google-Extended là token robots.txt dùng ở vai trò kiểm soát (không có user agent riêng), chưa đủ để kết luận Google tách tương tự. Cần đọc từng tài liệu gốc vì tên token và phạm vi khác nhau. (độ tin cậy: low)
- [COMPANY ANNOUNCEMENT / Công bố của công ty] Google liệt kê những việc có thể bỏ qua đối với Google Search, trong đó có: tạo file llms.txt (Google Search không dùng), chia nhỏ nội dung cho AI (không bắt buộc) và viết lại nội dung chỉ dành cho AI (không cần). [6] (độ tin cậy: high)

## Key companies and market players

Google, OpenAI và Perplexity là ba nhà cung cấp có tài liệu crawler được trích ở trên; không có dữ liệu thị phần trong bộ nguồn.

## Real-world use cases

Chưa xác minh: chưa có nghiên cứu trường hợp thực tế độc lập nào trong bộ nguồn.

## Business opportunities

Chưa xác minh: bộ nguồn không có số liệu về lưu lượng hay chuyển đổi từ công cụ trả lời AI.

## Technical opportunities

Cấu hình robots.txt theo từng crawler (tìm kiếm so với huấn luyện) là điểm kỹ thuật cụ thể mà các tài liệu gốc mô tả; cần đọc lại tài liệu gốc khi áp dụng vì tên token có thể đổi.

## Risks and limitations

- [OPINION / Ý kiến] Google khuyên chủ website xem hướng dẫn đánh giá lời khuyên SEO của bên thứ ba khi cân nhắc dịch vụ AEO/GEO; đây là quan điểm của một bên có lợi ích trực tiếp vì Google vận hành Search. [1] (độ tin cậy: medium)
- [INFERENCE / Suy luận] Suy luận: Google coi GEO vẫn là SEO, còn bài báo GEO coi đây là bài toán tối ưu riêng với kết quả đo được trên benchmark; hai góc nhìn chưa mâu thuẫn trực tiếp vì khác phạm vi. Bài báo có thử thêm trên Perplexity nhưng ở quy mô nhỏ, nên chưa đủ để kết luận cho mọi website. (độ tin cậy: low)

## Vietnam market relevance

Chưa xác minh: không có nguồn về hành vi tìm kiếm AI hay thị trường SEO tại Việt Nam trong báo cáo này.

## Short-term outlook (1-3 months)

Chưa xác minh: không đưa dự báo ngắn hạn.

## Medium-term outlook (6-12 months)

- [PREDICTION / Dự đoán] Dự báo (độ tin cậy thấp): hướng dẫn chính thức về hiển thị trong tìm kiếm AI có thể tiếp tục thay đổi theo sản phẩm; nên đối chiếu lại tài liệu gốc trước khi áp dụng. (độ tin cậy: low)

## Long-term outlook (1-3 years)

Chưa xác minh: không đưa dự báo dài hạn vì bộ nguồn không đủ cơ sở.

## Sources and citations

[1] Google's Guide to Optimizing for Generative AI Features on Google Search — https://developers.google.com/search/docs/fundamentals/ai-optimization-guide
    - Nhà xuất bản: Google Search Central
    - Ngày đăng: không rõ
    - Ngày thu thập: 2026-12-12T08:15:08.109Z
[2] GEO: Generative Engine Optimization — https://arxiv.org/abs/2311.09735
    - Nhà xuất bản: arXiv (Aggarwal et al.; KDD 2024)
    - Ngày đăng: 2023-11-16T00:00:00.000Z
    - Ngày thu thập: 2026-12-12T08:15:23.431Z
[3] Overview of OpenAI Crawlers — https://developers.openai.com/api/docs/bots
    - Nhà xuất bản: OpenAI
    - Ngày đăng: không rõ
    - Ngày thu thập: 2026-12-12T08:15:26.111Z
[4] Perplexity Crawlers — https://docs.perplexity.ai/docs/resources/perplexity-crawlers
    - Nhà xuất bản: Perplexity
    - Ngày đăng: không rõ
    - Ngày thu thập: 2026-12-12T08:15:29.276Z
[5] Google's common crawlers and user agents — https://developers.google.com/crawling/docs/crawlers-fetchers/google-common-crawlers
    - Nhà xuất bản: Google Crawling Infrastructure
    - Ngày đăng: không rõ
    - Ngày thu thập: 2026-12-12T08:16:46.891Z
[6] Google's Guide to Optimizing for Generative AI Features on Google Search: Mythbusting — https://developers.google.com/search/docs/fundamentals/ai-optimization-guide?hl=en
    - Nhà xuất bản: Google Search Central
    - Ngày đăng: không rõ
    - Ngày thu thập: 2026-12-26T15:26:16.166Z
[7] GEO: Generative Engine Optimization (full text) — https://arxiv.org/html/2311.09735
    - Nhà xuất bản: arXiv (Aggarwal et al.; KDD 2024)
    - Ngày đăng: 2023-11-16T00:00:00.000Z
    - Ngày thu thập: 2026-12-26T15:26:16.166Z

## Unresolved questions

Chưa xác minh: kết quả GEO-bench có áp dụng được cho website bất kỳ trên sản phẩm tìm kiếm thật hay không; phép thử trên Perplexity nạp nguồn bằng cách tải file lên.

Chưa kiểm hành vi thực tế của các crawler trên log máy chủ; chỉ xác nhận điều tài liệu nguồn viết.

Chưa xác minh tên và phạm vi các token robots.txt có còn đúng ở thời điểm bạn đọc hay không.

## Last updated

2026-12-26T15:26:16.166Z
