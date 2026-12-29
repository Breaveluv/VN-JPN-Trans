---
description: Quy tắc làm việc cố định cho dự án JP-VN Translate (đồng bộ Google Stitch, Superpowers TDD, Git tiếng Việt, bảo mật & kiểm thử).
---

# Quy tắc dự án JP-VN Translate

## 1. Đồng bộ giao diện với Google Stitch (MCP)
- Mỗi khi chỉnh sửa giao diện web (`cloudflare-worker/public/*.html`, `cloudflare-worker/public/css/app.css`, hoặc phần UI trong `cloudflare-worker/public/js/*.js`), **luôn đồng bộ cập nhật màn hình tương ứng trên Google Stitch**:
  - **Project ID:** `14064838976380955241` (`JP-VN Translate · UI Design`)
  - **Design System ID:** `assets/1d670636b7724eb7af773ce387ec1f54`
  - Dùng `edit_screens` khi sửa màn hình đã có, hoặc `generate_screen_from_text` khi thêm màn hình mới.
- Giữ đồng bộ cả 2 bảng màu mặc định **Studio Paper / Studio Slate** (thiết kế sản phẩm thủ công, phẳng, không dùng neon/gradient kiểu AI): **Light Mode mặc định** (`#F4F6F9` / `#FFFFFF` / `#172030` / Indigo `#1D428A`) và **Dark Mode** (`#13171F` / `#1A202B` / `#EDF1F7` / Cobalt `#4E82E5`), font **`Be Vietnam Pro`** + **`Noto Sans JP`**.

## 2. Quy ước Git & Bảo mật
- **Chỉ `git commit` / `git push` khi người dùng yêu cầu rõ ràng.**
- **Commit message luôn viết bằng tiếng Việt**, ngắn gọn, mô tả đúng thay đổi.
- Không bao giờ hardcode khóa mặc định (`ADMIN_KEY`, `ADMIN_EMAILS`, API keys) hay commit các tệp bí mật (`.dev.vars`, `.env`, `application-local.properties`).

## 3. Chuẩn sản phẩm & Giao tiếp
- Luôn trả lời người dùng bằng **tiếng Việt**, ngắn gọn, rõ ràng.
- Dự án hỗ trợ đầy đủ **5 ngôn ngữ (`vi`, `ja`, `en`, `ko`, `zh`)** và **3 mức kính ngữ/sắc thái (`casual`, `polite`, `keigo`)** — không hardcode nhãn chỉ có Nhật–Việt ở các màn hình đa ngôn ngữ.

## 4. Quy trình Superpowers TDD & Kiểm thử bắt buộc
- **Luật sắt TDD (`NO PRODUCTION CODE WITHOUT A FAILING TEST FIRST`):** Mọi tính năng mới, sửa lỗi (bugfix) hoặc thay đổi hành vi trên cả Cloudflare Worker và Java Spring Boot phải đi qua đúng chu trình **RED (viết test fail trước) → Verify RED (chạy thấy test fail đúng nguyên nhân) → GREEN (viết mã tối giản vừa đủ pass) → Verify GREEN (chạy pass toàn bộ suite) → REFACTOR (dọn trùng lặp, giữ xanh)**.
- **Chất lượng test:** Mỗi test phải kiểm chứng hành vi thực tế trên mã nguồn thật với kỳ vọng tường minh (không viết test chỉ grep chuỗi mã nguồn, không chỉ assert trên mock).
- **Xác minh toàn bộ bộ kiểm thử trước khi báo hoàn thành:**
  - **Cloudflare Worker & Harness:** chạy `npm run lint` (Biome `--error-on-warnings`), `node --test cloudflare-worker/test/worker.test.mjs`, `node harness/run-harness.mjs --strict`, và `npm run test:e2e` khi thay đổi luồng giao diện/API.
  - **Java Spring Boot:** chạy `.\gradlew.bat test --rerun-tasks`.
