# JP-VN Translate · Nền tảng Phiên dịch Hội thoại Đa ngôn ngữ AI (5 ngôn ngữ)

Ứng dụng web phiên dịch hội thoại video thời gian thực hỗ trợ **5 ngôn ngữ: Tiếng Việt (`vi`) · 日本語 (`ja`) · English (`en`) · 한국어 (`ko`) · 中文 (`zh`)**, kèm luyện hội thoại với AI, dịch đoạn văn bản/tài liệu/OCR ảnh, quản lý tài khoản & gói thời lượng và giao diện Mobile PWA.

- **Bản chạy thực tế (Live 24/7):** https://vn-jpn-trans.nam-bule12.workers.dev
- **Tài liệu đặc tả & kiến trúc v2.0:** [docs/Tai_lieu_dac_ta_va_kien_truc_JP-VN_Translate.md](docs/Tai_lieu_dac_ta_va_kien_truc_JP-VN_Translate.md)
- **Bảng quản lý tiến độ dự án:** [docs/JP-VN_Translate.xlsx](docs/JP-VN_Translate.xlsx)

---

## 1. Tính năng chính (F01 – F15)

| Nhóm | Tính năng | Mô tả |
| --- | --- | --- |
| **Hội thoại & Đa ngôn ngữ** | **F01–F05, F11** | Nhận dạng giọng nói & dịch tự do **5 ngôn ngữ (VN, JP, EN, KR, CN)**; kiểm tra Mic/Cam trước phòng; phụ đề song ngữ 2 cấp realtime; đọc bản dịch bằng giọng nói (TTS 5 ngôn ngữ). |
| **Phòng họp Video** | **F06, F12** | WebRTC P2P miễn phí + Daily Video SDK dự phòng; Lobby danh sách phòng đang mở; huy hiệu `👑 Chủ phòng`; đặt mật khẩu phòng tùy chọn; chặn cứng tối đa **2/2 người**. |
| **Thời lượng & Tài khoản** | **F13, F14** | Đăng ký/đăng nhập Email gắn gói (**Free 15p / Pro 60p / Business 240p**); đồng hồ đếm ngược; gia hạn trực tiếp trong phòng đồng bộ WebSocket 2 phía. |
| **Lưu trữ & Trợ lý AI** | **F07, F08, F10** | Lưu transcript bền vững (Cloudflare Durable Objects SQLite / MongoDB) và xuất `.txt`; Trợ lý giải thích ngữ pháp/Keigo trong phòng; chế độ **Nói chuyện với AI** 4 kịch bản. |
| **Dịch tài liệu & OCR** | **F09** | Dán văn bản dịch nhanh; dịch file `.txt`, `.csv`, `.md`, `.docx`, `.xlsx`, `.pdf`; nhận dạng chữ ảnh (Tesseract.js OCR 5 bộ chữ) kèm **Glossary** thuật ngữ riêng. |
| **Mobile & PWA** | **F15** | Giao diện di động chuyên biệt (`≤ 768px`) với Bottom Tab Bar, khung video 2 cột gọn, modal Bottom Sheet và `manifest.json`. |

---

## 2. Kiến trúc hệ thống

Dự án duy trì song song **2 môi trường chạy** đồng bộ nghiệp vụ:

1. **Cloudflare Workers (`cloudflare-worker/` — bản Live 24/7):**
   - Tách gọn thành **7 module**: `index.js` (Router + Rate Limit), `room-hub.js` (Durable Object SQLite), `ai.js`, `accounts.js`, `lobby.js`, `daily.js`, `utils.js`.
   - AI dịch đa tầng: OpenAI `gpt-4o-mini` (nếu có key) → Cloudflare Workers AI (`@cf/google/gemma-3-12b-it` → `@cf/meta/llama-3.3-70b-instruct-fp8-fast` → `@cf/meta/m2m100-1.2b`) → Google Translate GTX → Offline fallback.
2. **Spring Boot 3 (`src/` — Java 17, Gradle 8.14.3, Docker Compose + MongoDB):**
   - Chia package theo miền nghiệp vụ (`room`, `speech`, `translation`, `subtitle`, `transcript`, `chat`, `document`, `auth`, `video`, `metrics`, `config`, `web`).
   - Hỗ trợ dịch file Office/PDF đầy đủ bằng Apache POI & PDFBox.

---

## 3. Phương pháp đo độ trễ & Hiệu năng

Độ trễ hiển thị trên thanh công cụ được đo ở server từ lúc nhận yêu cầu câu nói (`POST /utterance` hoặc `/audio`) cho tới lúc hoàn tất dịch và gửi phụ đề về phòng:

- **Luồng Web Speech API (mặc định trên trình duyệt):**
  - *Bản tạm thời (`interim`):* Mục tiêu **< 2 giây** nhờ nhận diện trực tiếp từng cụm từ trong lúc nói.
  - *Bản ổn định (`final`):* Mục tiêu **< 4 giây** cho câu thông thường.
- **Luồng OpenAI Whisper (khi cấu hình `OPENAI_API_KEY`):**
  - Âm thanh được cắt theo đoạn **3,5 giây**, vì vậy tổng độ trễ đầu-cuối (từ lúc bắt đầu đoạn nói đến lúc hiện phụ đề chốt) sẽ gồm thời gian cắt đoạn + thời gian gọi Whisper + thời gian dịch LLM (thực tế khoảng **4–6 giây**).

---

## 4. Minh bạch dữ liệu âm thanh & Bảo mật

### 4.1 Xử lý âm thanh và dịch vụ bên thứ ba
- **Server ứng dụng (Cloudflare Workers / Spring Boot) không lưu tệp ghi âm (`.webm`/`.wav`)** xuống đĩa hay cơ sở dữ liệu.
- Tuy nhiên, để nhận dạng giọng nói và dịch thuật, dữ liệu đi qua các dịch vụ bên thứ ba sau:
  - **Web Speech API (mặc định trên Chrome/Edge/Safari):** Âm thanh được trình duyệt gửi tới máy chủ nhận dạng giọng nói của nhà cung cấp trình duyệt (Google / Apple) theo chính sách quyền riêng tư của họ.
  - **OpenAI Whisper / GPT (tùy chọn khi cấu hình `OPENAI_API_KEY`):** Đoạn audio 3,5 giây và văn bản được gửi qua API của OpenAI (theo chính sách API Data Usage của OpenAI).
  - **Cloudflare Workers AI:** Văn bản cần dịch được xử lý qua hạ tầng AI của Cloudflare.
  - **Daily Video SDK (tùy chọn):** Truyền video/audio qua hạ tầng Daily khi người dùng bật chế độ dự phòng Daily.

### 4.2 Các lớp bảo mật đã áp dụng ở Server
- **Xác thực bắt buộc bằng Token cho mọi phòng (kể cả phòng công khai):**
  - Khi tạo phòng (`POST /api/rooms`) hoặc xác thực vào phòng (`POST /api/rooms/{code}/verify` / `/presence`), server cấp **participant token** (`hostToken` / `token`).
  - Mọi yêu cầu kết nối **WebSocket (`/ws`)**, tải bản ghi (**`GET /api/rooms/{code}/transcript`**, **`GET /api/rooms/{code}/transcript.txt`**), gửi câu nói (`/utterance`) và hỏi trợ lý (`/chat`) đều **bắt buộc kiểm tra token hợp lệ ở server (`401 Unauthorized`)**. Người ngoài nhìn thấy mã phòng trên Lobby không thể đọc trộm transcript hay kết nối WebSocket.
- **Băm mật khẩu an toàn:** Mật khẩu tài khoản băm bằng **PBKDF2-SHA256** (Worker) / **SHA-256 có salt** (Spring Boot), cookie phiên `HttpOnly; SameSite=Lax`; mật khẩu phòng băm bằng **SHA-256 có salt**.
- **Chống vượt giới hạn Chatbot & Spam API:**
  - Trợ lý song ngữ giới hạn **20 lượt/phòng** VÀ áp dụng **hạn mức tổng theo ngày ở server** (**40 lượt/ngày** theo IP cho khách, **100 lượt/ngày** theo tài khoản đã đăng nhập — tạo thêm phòng mới cũng không vượt được).
  - Áp dụng **Rate Limit theo IP (`429 Too Many Requests`)** trên toàn bộ API dịch, AI Partner, tạo phòng và đăng nhập.
  - Khóa cứng gửi câu dịch/chat ở server (`403 Forbidden`) khi phòng hết thời lượng gói.

---

## 5. Cách chạy cục bộ & Kiểm thử

### Chạy Spring Boot (Gradle)
```powershell
.\gradlew.bat test
.\gradlew.bat bootRun --args="--server.port=8082"
```

### Chạy Docker Compose (Spring Boot + MongoDB 7)
```powershell
docker compose up --build
```

### Chạy Cloudflare Worker cục bộ
```powershell
cd cloudflare-worker
npm install
npx wrangler dev --port 8787
```
