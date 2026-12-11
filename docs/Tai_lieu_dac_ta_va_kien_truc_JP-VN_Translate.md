# JP-VN Translate · Tài liệu Đặc tả và Kiến trúc Hệ thống

- **Phiên bản:** 2.0 (Bản mở rộng đa ngôn ngữ & Production-ready)
- **Ngày cập nhật:** 11/12/2026
- **Người thực hiện:** Nguyễn Việt Nam (Breaveluv)
- **Mã nguồn:** https://github.com/Breaveluv/VN-JPN-Trans
- **Bản chạy thực tế (Live):** https://vn-jpn-trans.nam-bule12.workers.dev

---

## 1. Tổng quan

**JP-VN Translate** là nền tảng hỗ trợ giao tiếp và biên phiên dịch đa ngôn ngữ thời gian thực chạy trực tiếp trên trình duyệt (Desktop & Mobile PWA). Khởi đầu từ bài toán hội thoại song ngữ Nhật–Việt, hệ thống đã được mở rộng hỗ trợ **5 ngôn ngữ: Tiếng Việt (`vi`), 日本語 (`ja`), English (`en`), 한국어 (`ko`), 中文 (`zh`)**, đáp ứng trọn vẹn nhu cầu giao tiếp trực tiếp, học tập với AI và dịch tài liệu công sở/IT.

Mục tiêu kỹ thuật cốt lõi:
- Luồng thu âm → nhận dạng giọng nói → dịch ngữ cảnh → hiển thị phụ đề song ngữ chạy mượt từ đầu đến cuối.
- Độ trễ mục tiêu: **bản tạm thời < 2 giây**, **bản ổn định < 4 giây**.
- Vận hành song song ở **2 kiến trúc**: **Cloudflare Workers + Durable Objects (Live 24/7, chi phí 0đ)** và **Spring Boot 3 (Java 17/Gradle + MongoDB + Docker Compose)** cho môi trường doanh nghiệp tự triển khai.

---

## 2. Phạm vi tính năng (F01 – F15)

Toàn bộ các tính năng cốt lõi lẫn tính năng mở rộng đã được triển khai hoàn chỉnh:

### 2.1 Hội thoại & Phiên dịch thời gian thực
- **F01 – Thu âm micro & Kiểm tra thiết bị:** Tự chia đoạn âm thanh 3,5 giây, thanh sóng âm trực tiếp và màn hình kiểm tra Micro/Camera trước khi vào phòng.
- **F02 – Nhận dạng giọng nói 5 ngôn ngữ (ASR):** Tự động nhận diện 5 bộ chữ (`LanguageDetector`), hỗ trợ OpenAI Whisper API và tự chuyển sang Web Speech API trên trình duyệt khi không có API key.
- **F03 – Dịch thuật AI theo ngữ cảnh IT & công sở:** Prompt chuyên biệt cho cặp Nhật–Việt (kính ngữ Keigo, phiên âm Romaji tên riêng, thuật ngữ IT) và prompt đa ngữ cho 5 ngôn ngữ.
- **F04 – Phụ đề song ngữ 2 cấp thời gian thực:** Hiển thị bản tạm thời và bản đã chốt, đồng bộ tức thời qua WebSocket/STOMP, có bảng đo độ trễ trực tiếp.
- **F05 – Đọc bản dịch bằng giọng nói (TTS):** Web Speech Synthesis cho cả 5 ngôn ngữ (`vi-VN`, `ja-JP`, `en-US`, `ko-KR`, `zh-CN`), có nút bật/tắt.

### 2.2 Phòng họp, Lưu trữ & Quản lý gói
- **F06 – Phòng họp Video 2 phía:** WebRTC P2P miễn phí (gộp track video/audio, xử lý glare rollback) kết hợp Daily Video SDK dự phòng 1 chạm khi gặp tường lửa NAT.
- **F07 – Lưu bền vững & Xuất bản ghi (.txt):** Lưu transcript song ngữ vào Cloudflare Durable Objects SQLite (bản live) và MongoDB (bản Spring Boot), cho tải file `.txt`.
- **F11 – Mở rộng đa ngôn ngữ (VN / JP / EN / KR / CN):** Bộ chọn nhanh dạng thẻ (*Language Chips*), chọn tự do cặp ngôn ngữ **Nghe → Dịch sang** ngay trong phòng họp.
- **F12 – Quản lý phòng họp nâng cao:** Danh sách phòng đang mở (*Lobby*), đặt mật khẩu tùy chọn, huy hiệu **`👑 Chủ phòng`** đồng bộ 2 phía và chặn cứng tối đa **2/2 người** kèm hộp thoại cảnh báo.
- **F13 – Giới hạn thời lượng họp & Nâng cấp gói:** Đồng hồ đếm ngược thời gian họp theo gói (**Free: 15 phút**, **Pro: 60 phút**, **Business: 240 phút**), cảnh báo trước 2 phút và cho phép nâng cấp gia hạn trực tiếp không ngắt cuộc gọi.

### 2.3 Trợ lý AI, Dịch tài liệu & Trải nghiệm di động
- **F08 – Trợ lý giải thích song ngữ trong phòng:** Giữ ngữ cảnh 8 câu gần nhất, bấm vào bất kỳ dòng phụ đề nào để hỏi ngữ pháp/Keigo; giới hạn 20 lượt/phòng kèm bộ lọc nội dung.
- **F09 – Dịch văn bản, Tài liệu & OCR ảnh:** Dán đoạn text dịch nhanh, dịch file `.txt/.csv/.md/.docx/.xlsx/.pdf`, nhận dạng chữ trên ảnh (Tesseract.js OCR 5 bộ chữ) và áp dụng bảng thuật ngữ riêng (*Glossary*).
- **F10 – Luyện hội thoại trực tiếp với AI (AI Partner):** Thực hành nói 5 ngôn ngữ theo 4 tình huống (Đồng nghiệp IT, Phỏng vấn, Đối tác khách hàng, Đời thường) kèm mẹo ngữ pháp.
- **F14 – Đăng nhập tài khoản, Bảo mật Server & Rate Limit:** Đăng ký/đăng nhập Email gắn gói người dùng, băm mật khẩu, token vào phòng và giới hạn tần suất theo IP.
- **F15 – Giao diện Mobile chuyên biệt & PWA:** Thanh điều hướng đáy màn hình (*Bottom Tab Bar*), khung video 2 cột gọn cho màn hình dọc, modal dạng *Bottom Sheet* và `manifest.json` hỗ trợ cài ra màn hình chính.

---

## 3. Người dùng và kịch bản chính

- **Đối tượng phục vụ:** Kỹ sư IT / BrSE làm việc với đối tác Nhật–Hàn–Trung–Anh, sinh viên luyện ngoại ngữ, và doanh nghiệp SME cần họp nhanh xuyên ngôn ngữ.
- **Kịch bản chính:**
  1. Người A đăng nhập (hoặc dùng chế độ khách Free 15 phút), chọn ngôn ngữ sẽ nói (1 trong 5 ngôn ngữ), đặt mật khẩu nếu cần và tạo phòng (`👑 Chủ phòng`).
  2. Người B vào phòng qua mã 8 ký tự, link mời trực tiếp hoặc chọn từ **Danh sách phòng đang mở** (nhập mật khẩu nếu phòng có khóa). Người thứ 3 cố vào sẽ bị chặn bởi giới hạn 2/2.
  3. Hai bên bật micro/camera (WebRTC P2P hoặc Daily SDK), chọn cặp ngôn ngữ Nghe/Dịch và trao đổi với phụ đề song ngữ realtime + TTS.
  4. Đồng hồ đếm ngược hiển thị thời lượng còn lại; nếu sắp hết giờ, chủ phòng có thể nâng cấp gói (Pro/Business) để gia hạn tức thời cho cả 2 phía.
  5. Cuối buổi, hai bên xuất bản ghi `.txt` và rời phòng; hệ thống giải phóng tài nguyên và dọn phòng khỏi Lobby.

---

## 4. Kiến trúc tổng thể

```
[Trình duyệt A (Desktop/Mobile)] ──┐                        ┌── [Trình duyệt B (Desktop/Mobile)]
  Mic, Cam, Web Speech, PWA        │                        │   Mic, Cam, Web Speech, PWA
                                   ▼                        ▼
                    [WebRTC P2P (STUN) / Daily Video SDK dự phòng]
                                   │
                                   │ WebSocket (Phụ đề, Signaling, Presence, Plan Sync)
                                   ▼
   ┌───────────────────────────────────────────────────────────────────────┐
   │  Bản Live: Cloudflare Workers (7 module) + Durable Objects SQLite     │
   │   • index.js (Router + Rate Limit)   • room-hub.js (RoomHub DO)       │
   │   • ai.js (Workers AI / OpenAI)      • accounts.js (Auth + Plan)      │
   │   • lobby.js (Danh sách phòng)       • daily.js & utils.js            │
   ├───────────────────────────────────────────────────────────────────────┤
   │  Bản Tự chủ: Spring Boot 3 (Java 17, Gradle) + STOMP + MongoDB/Docker │
   │   • room, speech, translation, subtitle, transcript, chat, document   │
   │   • auth, video, metrics, config (RateLimitService), web              │
   └───────────────────────────────────────────────────────────────────────┘
                                   │
                                   ▼
        [AI Pipeline đa tầng: OpenAI → Gemma 3 12B → Llama 3.3 70B → M2M100 → Google]
```

---

## 5. Luồng âm thanh, dịch thuật và phương pháp đo độ trễ

- **Hai luồng nhận dạng giọng nói:**
  - *Luồng Web Speech API (mặc định):* Nhận diện liên tục từng cụm từ (*interim* và *final*), cho phép hiển thị **bản tạm thời < 2 giây** và **bản chốt < 4 giây**.
  - *Luồng OpenAI Whisper (khi có `OPENAI_API_KEY`):* Cắt đoạn audio mỗi 3,5 giây gửi lên backend → Whisper → LLM; tổng độ trễ đầu-cuối khoảng **4–6 giây** (bao gồm 3,5 giây thu đoạn + thời gian xử lý API).
- **Phương pháp đo độ trễ:** `LatencyTracker` (Spring Boot) và `computeMetrics()` (Cloudflare DO) đo thời gian xử lý từ lúc server nhận yêu cầu câu nói đến khi trả về bản dịch, đồng thời tách riêng chỉ số cho bản tạm thời và bản đã chốt.

---

## 6. Dịch vụ bên ngoài & Chiến lược dự phòng

| Thành phần | Lựa chọn chính | Dự phòng (Fallback) | Trạng thái |
| --- | --- | --- | --- |
| Video & Audio | WebRTC P2P miễn phí | Daily Video SDK (`DAILY_API_KEY`) | Đã triển khai |
| Nhận dạng giọng nói (ASR) | Web Speech API (5 ngôn ngữ) | OpenAI Whisper (`OPENAI_API_KEY`) | Đã triển khai |
| Dịch AI ngữ cảnh | Cloudflare Workers AI (`gemma-3-12b-it` → `llama-3.3-70b`) | OpenAI `gpt-4o-mini` → `m2m100-1.2b` → Google GTX → Offline | Đã triển khai |
| OCR ảnh & PDF | Tesseract.js (5 bộ chữ) & PDF.js (trình duyệt) | Apache PDFBox & Apache POI (Spring Boot) | Đã triển khai |
| Lưu trữ bền vững | Cloudflare Durable Objects SQLite | MongoDB 7 (Docker Compose) / In-memory | Đã triển khai |

---

## 7. Quyết định kỹ thuật nổi bật

1. **Kiến trúc song song Cloudflare Workers + Spring Boot:** Cloudflare Workers đảm bảo bản live chạy 24/7 với độ trễ edge thấp và chi phí 0đ; Spring Boot (Gradle + MongoDB + Docker) đảm bảo khả năng triển khai nội bộ (on-premise) cho doanh nghiệp và dịch file Office lớn (`.docx`, `.xlsx`, `.pdf`).
2. **Tách module Cloudflare Worker:** Tách từ 1 file đơn lẻ hơn 1.160 dòng sang 7 module chuyên biệt (`index.js`, `room-hub.js`, `ai.js`, `accounts.js`, `lobby.js`, `daily.js`, `utils.js`) để dễ bảo trì và mở rộng.
3. **Fallback đa tầng cho AI & Video:** Tránh điểm lỗi đơn lẻ (Single Point of Failure) khi API key hết hạn hoặc vượt hạn mức miễn phí.

---

## 8. Dữ liệu, Minh bạch bên thứ ba và Bảo mật

- **Minh bạch xử lý âm thanh:** Server ứng dụng **không lưu tệp ghi âm** lên đĩa hay cơ sở dữ liệu. Âm thanh được gửi trực tiếp qua dịch vụ nhận dạng giọng nói của trình duyệt (**Web Speech API** → máy chủ Google/Apple) hoặc **OpenAI Whisper API** (nếu bật); văn bản được dịch qua **Cloudflare Workers AI** / **OpenAI API**.
- **Mật khẩu tài khoản:** Băm bằng **PBKDF2-SHA256** (10.000 vòng, salt 16 byte trên Worker) và **SHA-256 có salt** (Spring Boot), xác thực so sánh thời gian cố định (*constant-time*), phiên lưu qua cookie **`HttpOnly; SameSite=Lax; Secure`**.
- **Xác thực bắt buộc bằng Token cho MỌI phòng (cả công khai lẫn mật khẩu):** Mọi phòng chỉ cấp `roomToken` cho chủ phòng hoặc người tham gia đã vượt qua `/verify` (chưa đầy 2/2). Tất cả kết nối **WebSocket `/ws`**, **`GET /transcript`**, **`GET /transcript.txt`**, `/utterance` và `/chat` đều bắt buộc có token hợp lệ (`401 Unauthorized` nếu thiếu).
- **Chống lạm dụng Chatbot & API ở Server:**
  - Chatbot giới hạn **20 lượt/phòng** kết hợp **hạn mức ngày theo tài khoản/IP ở server** (40 lượt/ngày cho khách theo IP, 100 lượt/ngày theo tài khoản) — tạo nhiều phòng mới không thể vượt hạn mức.
  - Chặn cứng tối đa **2/2 người** mỗi phòng, khóa gửi câu khi hết thời lượng gói (`403`) và áp dụng **Rate Limit theo IP (`429`)** trên toàn bộ API AI.

---

## 9. Kế hoạch & Kết quả kiểm thử

- **Unit Test tự động (JUnit 5 / Gradle):**
  - `LanguageDetectorTest`: Kiểm thử nhận diện chính xác cả 5 ngôn ngữ (`vi`, `ja`, `en`, `ko`, `zh`).
  - `RoomServiceTest`: Tạo mã phòng 8 ký tự, chuẩn hóa mã, vòng đời phòng.
  - `SecurityAndAccountTest`: Kiểm thử băm mật khẩu phòng, chặn người thứ 3, nâng cấp gói, đăng ký/đăng nhập/đăng xuất tài khoản và Rate Limit IP.
  - `LatencyTrackerTest` & `FeaturesF07ToF09Test`: Đo độ trễ, xuất transcript `.txt`, chatbot 20 lượt + bộ lọc nội dung, dịch tài liệu kèm Glossary.
- **Kiểm tra cú pháp Worker:** `node --check` trên toàn bộ 7 module Worker + `room.js` + `subtitles.js` đều đạt.

---

## 10. Rủi ro và hướng xử lý

| Mã | Rủi ro | Mức độ | Trạng thái | Hướng xử lý đã áp dụng |
| --- | --- | --- | --- | --- |
| R01 | Nhận dạng giọng nói kém khi ồn | Cao | Đang theo dõi | Màn hình kiểm tra Mic/Cam trước phòng + ô gõ nhanh song song |
| R02 | Động từ tiếng Nhật ở cuối câu gây trễ | Cao | Đã xử lý | Phụ đề 2 cấp (bản tạm <2s, bản chốt <4s) |
| R03 | Chi phí API AI vượt ngân sách | Trung bình | Đã xử lý | Cloudflare Workers AI miễn phí (Gemma 3 / Llama 3.3 / M2M100) |
| R04 | WebRTC P2P bị tường lửa công ty chặn | Trung bình | Đã xử lý | Tích hợp Daily Video SDK dự phòng 1 chạm |
| R05 | Phình to mã nguồn khi mở rộng | Trung bình | Đã xử lý | Tách 7 module ở Worker & phân package theo miền ở Spring Boot |
| R06 | Spam API làm hết quota AI miễn phí | Cao | Đã xử lý | Rate Limit theo IP (429) & chặn hết giờ ở server (403) |
| R07 | Lộ mật khẩu hoặc giả mạo nâng cấp gói | Cao | Đã xử lý | Băm SHA-256/PBKDF2, token phòng & gắn gói theo tài khoản đăng nhập |

---

## 11. Định hướng mở rộng giai đoạn tiếp theo (v3.0)

- Tích hợp cổng thanh toán thật (VNPay / MoMo / Stripe) cho luồng nâng cấp gói Pro/Business.
- Hỗ trợ đăng nhập nhanh qua Google OAuth 2.0 và lưu lịch sử các phòng đã họp theo tài khoản.
- Bổ sung tóm tắt biên bản cuộc họp tự động bằng AI (*Meeting Summary & Action Items*) và mở rộng phòng nhóm 3–5 người.

---

## 12. Lịch sử thay đổi

| Phiên bản | Ngày | Nội dung |
| --- | --- | --- |
| 0.1 | 10/12/2026 | Bản nháp đầu tiên (2 ngôn ngữ Nhật–Việt, F01–F04) |
| 1.0 | 10/12/2026 | Hoàn thiện F01–F09, chuyển Gradle, triển khai live Cloudflare Workers + WebRTC + Daily |
| 2.0 | 11/12/2026 | Mở rộng 5 ngôn ngữ, AI Partner, OCR/PDF, Chủ phòng, Đếm ngược & Gói tài khoản, Bảo mật Server, Tách module Worker và Giao diện Mobile PWA |
