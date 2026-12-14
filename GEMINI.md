---
description: Quy tắc làm việc cố định cho dự án JP-VN Translate (đồng bộ Google Stitch, Git tiếng Việt, bảo mật & kiểm thử).
---

# Quy tắc dự án JP-VN Translate

## 1. Đồng bộ giao diện với Google Stitch (MCP)
- Mỗi khi chỉnh sửa giao diện web (`cloudflare-worker/public/*.html`, `cloudflare-worker/public/css/app.css`, hoặc phần UI trong `cloudflare-worker/public/js/*.js`), **luôn đồng bộ cập nhật màn hình tương ứng trên Google Stitch**:
  - **Project ID:** `14064838976380955241` (`JP-VN Translate · UI Design`)
  - **Design System ID:** `assets/1d670636b7724eb7af773ce387ec1f54`
  - Dùng `edit_screens` khi sửa màn hình đã có, hoặc `generate_screen_from_text` khi thêm màn hình mới.
- Giữ đồng bộ cả 2 bảng màu mặc định **Hoa Anh Đào (Sakura Rose)**: **Dark Mode** (`#131016` / `#1C1721` / `#F472B6`) và **Light Mode** (`#FDF8FA` / `#FFFFFF` / `#BE185D`).

## 2. Quy ước Git & Bảo mật
- **Chỉ `git commit` / `git push` khi người dùng yêu cầu rõ ràng.**
- **Commit message luôn viết bằng tiếng Việt**, ngắn gọn, mô tả đúng thay đổi.
- Không bao giờ hardcode khóa mặc định (`ADMIN_KEY`, `ADMIN_EMAILS`, API keys) hay commit các tệp bí mật (`.dev.vars`, `.env`, `application-local.properties`).

## 3. Chuẩn sản phẩm & Giao tiếp
- Luôn trả lời người dùng bằng **tiếng Việt**, ngắn gọn, rõ ràng.
- Dự án hỗ trợ đầy đủ **5 ngôn ngữ (`vi`, `ja`, `en`, `ko`, `zh`)** và **3 mức kính ngữ/sắc thái (`casual`, `polite`, `keigo`)** — không hardcode nhãn chỉ có Nhật–Việt ở các màn hình đa ngôn ngữ.

## 4. Kiểm thử trước khi báo hoàn thành
- Khi sửa mã Cloudflare Worker: chạy `node --check` trên toàn bộ file JS và `node --test cloudflare-worker/test/worker.test.mjs`.
- Khi sửa mã Java Spring Boot: chạy `.\gradlew.bat test`.
