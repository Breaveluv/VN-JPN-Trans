# Thư mục Skills (Bộ quy trình kỹ thuật `gstack`)

Thư mục này chứa **12 skill tiêu biểu nhất** được trích từ bộ `garrytan/gstack` để bạn dễ dàng mở đọc trực tiếp trong dự án và chạy thử ngay trên Antigravity.

*(Toàn bộ **65/65 skill** đầy đủ đã được cài toàn cục tại `C:\Users\nambu\.gemini\config\skills\` và tự động sẵn sàng cho mọi dự án trên máy bạn.)*

---

## Danh sách Skill & Câu lệnh chạy thử

| Skill | File mở đọc | Mục đích | Câu lệnh gõ vào chat để chạy thử |
| --- | --- | --- | --- |
| **Health** | [gstack-health/SKILL.md](gstack-health/SKILL.md) | Chấm điểm sức khỏe mã nguồn (compile, test, quy mô, đề xuất). | `/health` hoặc *"chạy health check cho dự án"* |
| **Review** | [gstack-review/SKILL.md](gstack-review/SKILL.md) | Soi diff tìm lỗi CRITICAL, bảo mật và edge cases trước khi push. | `/review` hoặc *"dùng gstack-review soi lại diff"* |
| **QA** | [gstack-qa/SKILL.md](gstack-qa/SKILL.md) | Kiểm thử trực tiếp luồng người dùng trên trình duyệt & sửa lỗi. | `/qa` hoặc *"test luồng tạo phòng trên localhost"* |
| **Design Review** | [gstack-design-review/SKILL.md](gstack-design-review/SKILL.md) | Rà soát thẩm mỹ UI/UX, khoảng cách, tương phản, responsive. | `/design-review` hoặc *"đánh giá giao diện trang chủ"* |
| **Test Audit** | [gstack-test-audit/SKILL.md](gstack-test-audit/SKILL.md) | Kiểm tra bộ test hiện tại xem thiếu ca nào hoặc test nào yếu. | `/test-audit` hoặc *"audit bộ test hiện tại"* |
| **Office Hours** | [gstack-office-hours/SKILL.md](gstack-office-hours/SKILL.md) | Phản biện ý tưởng sản phẩm kiểu Y Combinator trước khi làm. | `/office-hours` hoặc *"phản biện ý tưởng tính năng mới"* |
| **Plan CEO Review** | [gstack-plan-ceo-review/SKILL.md](gstack-plan-ceo-review/SKILL.md) | Đánh giá chiến lược sản phẩm, phạm vi và giá trị kinh doanh. | `/plan-ceo-review` |
| **Plan Eng Review** | [gstack-plan-eng-review/SKILL.md](gstack-plan-eng-review/SKILL.md) | Khóa chặt kiến trúc kỹ thuật, luồng dữ liệu và edge cases. | `/plan-eng-review` |
| **Spec** | [gstack-spec/SKILL.md](gstack-spec/SKILL.md) | Biến ý tưởng mơ hồ thành đặc tả kỹ thuật chi tiết. | `/spec` hoặc *"viết spec cho tính năng X"* |
| **Ship** | [gstack-ship/SKILL.md](gstack-ship/SKILL.md) | Chạy review + test + chuẩn hóa trước khi commit/mở PR. | `/gstack-ship` |
| **Retro** | [gstack-retro/SKILL.md](gstack-retro/SKILL.md) | Tổng kết tiến độ, phân tích lịch sử commit trong tuần. | `/retro` hoặc *"tổng kết tuần này đã ship những gì"* |
| **Careful** | [gstack-careful/SKILL.md](gstack-careful/SKILL.md) | Bật chế độ an toàn cảnh báo trước các lệnh phá hủy (`rm`, drop DB...). | `/careful` |

---

## Cách đọc 1 file `SKILL.md`
Mỗi file `SKILL.md` gồm 2 phần:
1. **Frontmatter YAML (`--- ... ---`)**: Khai báo `name`, `description`, `triggers` để AI biết khi nào cần kích hoạt skill.
2. **Quy trình từng bước (`Step 1`, `Step 2`...)**: Luật chơi, tiêu chí chấm điểm và các ràng buộc cứng (`HARD GATE`) mà AI phải tuân theo khi chạy skill đó.
