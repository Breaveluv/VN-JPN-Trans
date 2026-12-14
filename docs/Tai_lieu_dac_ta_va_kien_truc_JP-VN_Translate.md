# JP-VN Translate · Tài liệu Đặc tả và Kiến trúc Hệ thống

- **Phiên bản:** 3.1 (Full SaaS, Phòng nhóm, Thông dịch 180°, Kính ngữ 3 mức & CI/CD)
- **Thời gian thực hiện:** 10/12/2026 – 06/01/2027 (4 tuần)
- **Ngày cập nhật:** 06/01/2027
- **Người thực hiện:** Nguyễn Việt Nam (Breaveluv)
- **Mã nguồn:** https://github.com/Breaveluv/VN-JPN-Trans
- **Bản chạy thực tế (Live):** https://vn-jpn-trans.nam-bule12.workers.dev

---

## 1. Tổng quan

**JP-VN Translate** là nền tảng giao tiếp, biên phiên dịch đa ngôn ngữ thời gian thực và cộng tác cuộc họp bằng AI chạy trực tiếp trên trình duyệt (Desktop & Mobile PWA). Khởi đầu từ bài toán hội thoại song ngữ Nhật–Việt, hệ thống đã phát triển thành sản phẩm hoàn chỉnh hỗ trợ **5 ngôn ngữ: Tiếng Việt (`vi`), 日本語 (`ja`), English (`en`), 한국어 (`ko`), 中文 (`zh`)**, phục vụ trọn vẹn từ họp trực tuyến, thông dịch trực tiếp mặt đối mặt trên 1 máy, dịch tài liệu/ảnh OCR, quản lý thư viện thuật ngữ đến lập biên bản cuộc họp tự động.

Mục tiêu kỹ thuật cốt lõi:
- Luồng thu âm → nhận dạng giọng nói → dịch ngữ cảnh kèm kính ngữ & Glossary → hiển thị phụ đề song ngữ chạy mượt từ đầu đến cuối.
- Độ trễ mục tiêu: **bản tạm thời < 2 giây**, **bản ổn định < 4 giây** (qua luồng Web Speech API mặc định).
- Vận hành song song ở **2 kiến trúc**: **Cloudflare Workers (8 module) + Durable Objects SQLite (Live 24/7, chi phí 0đ)** và **Spring Boot 3 (Java 17/Gradle + MongoDB + Docker Compose)** cho môi trường doanh nghiệp tự triển khai.

---

## 2. Phạm vi tính năng (F01 – F21)

Toàn bộ các tính năng cốt lõi lẫn mở rộng phiên bản v3.1 đã được triển khai hoàn chỉnh và kiểm thử tự động:

### 2.1 Hội thoại & Phiên dịch thời gian thực
- **F01 – Thu âm micro & Kiểm tra thiết bị:** Tự chia đoạn âm thanh 3,5 giây, thanh sóng âm trực tiếp và màn hình kiểm tra Micro/Camera trước khi vào phòng.
- **F02 – Nhận dạng giọng nói 5 ngôn ngữ (ASR):** Tự động nhận diện 5 bộ chữ (`LanguageDetector`), hỗ trợ OpenAI Whisper API và tự chuyển sang Web Speech API trên trình duyệt khi không có API key.
- **F03 – Dịch thuật AI theo ngữ cảnh IT & công sở:** Prompt chuyên biệt cho cặp Nhật–Việt (kính ngữ, phiên âm Romaji tên riêng, thuật ngữ IT) và prompt đa ngữ cho 5 ngôn ngữ; có bộ nhớ đệm `TRANSLATE_CACHE` (200 mục) và bộ làm sạch/kiểm tra đầu ra LLM.
- **F04 – Phụ đề song ngữ 2 cấp thời gian thực:** Hiển thị bản tạm thời và bản đã chốt, đồng bộ tức thời qua WebSocket/STOMP, có bảng đo độ trễ trực tiếp.
- **F05 – Đọc bản dịch bằng giọng nói (TTS):** Web Speech Synthesis cho cả 5 ngôn ngữ (`vi-VN`, `ja-JP`, `en-US`, `ko-KR`, `zh-CN`), có nút bật/tắt.
- **F21 – Bộ chọn 3 mức Kính ngữ / Sắc thái (Keigo Selector):** Cho phép chuyển đổi trực tiếp giữa **Lịch sự (`polite` — `です・ます`)**, **Kính ngữ công sở (`keigo` — `敬語: 尊敬語・謙譲語・丁寧語`)** và **Thân mật (`casual` — `タメ口`)** trên cả 3 màn hình (Dịch văn bản/Tài liệu, Phòng họp trực tiếp, Thông dịch 1 máy 180°); tách khóa cache theo sắc thái và đồng bộ ở cả Worker lẫn Spring Boot.

### 2.2 Phòng họp, Lưu trữ & Quản lý gói
- **F06 – Phòng họp Video đa phía:** WebRTC P2P miễn phí (gộp track video/audio, xử lý glare rollback) kết hợp Daily Video SDK dự phòng 1 chạm khi gặp tường lửa NAT.
- **F07 – Lưu bền vững & Xuất bản ghi (.txt):** Lưu transcript song ngữ vào Cloudflare Durable Objects SQLite (bản live) và MongoDB (bản Spring Boot), cho tải file `.txt` có xác thực token.
- **F11 – Mở rộng đa ngôn ngữ (VN / JP / EN / KR / CN):** Bộ chọn nhanh dạng thẻ (*Language Chips*), chọn tự do cặp ngôn ngữ **Nghe → Dịch sang** ngay trong phòng họp.
- **F12 – Quản lý phòng họp nâng cao:** Danh sách phòng đang mở (*Lobby*), đặt mật khẩu tùy chọn (băm SHA-256 có salt), huy hiệu **`👑 Chủ phòng`** đồng bộ các phía.
- **F13 – Giới hạn thời lượng họp & Nâng cấp gói:** Đồng hồ đếm ngược thời gian họp theo gói (**Free: 15 phút**, **Pro: 60 phút**, **Business: 240 phút**), cảnh báo trước 2 phút và cho phép nâng cấp gia hạn trực tiếp không ngắt cuộc gọi.
- **F19 – Phòng họp nhóm theo gói & Điều phối chủ phòng:** Mở rộng số người tham gia theo gói (**Free: tối đa 2 người · Pro: tối đa 4 người · Business: tối đa 6 người**) kèm hộp thoại cảnh báo khi phòng đầy; bộ quyền chủ phòng (**Khóa/Mở khóa phòng**, **Tắt micro khách**, **Mời khách ra**).

### 2.3 Trợ lý AI, Biên bản họp, Thông dịch 180° & Tài liệu
- **F08 – Trợ lý giải thích song ngữ trong phòng:** Giữ ngữ cảnh 8 câu gần nhất, bấm vào bất kỳ dòng phụ đề nào để hỏi ngữ pháp/Keigo; giới hạn 20 lượt/phòng kèm hạn mức ngày ở server và bộ lọc nội dung.
- **F09 – Dịch văn bản, Tài liệu & OCR ảnh:** Dán đoạn text dịch nhanh (tự dịch khi dán hoặc đổi sắc thái), dịch file `.txt/.csv/.md/.docx/.xlsx/.pdf`, nhận dạng chữ trên ảnh (Tesseract.js OCR 5 bộ chữ) và áp dụng bảng thuật ngữ riêng (*Glossary*).
- **F10 – Luyện hội thoại trực tiếp với AI (AI Partner):** Thực hành nói 5 ngôn ngữ theo 4 tình huống (Đồng nghiệp IT, Phỏng vấn, Đối tác khách hàng, Đời thường) kèm mẹo ngữ pháp.
- **F16 – Biên bản cuộc họp AI (AI Meeting Minutes):** Tạo biên bản tự động từ bản ghi hội thoại gồm tóm tắt nội dung, các quyết định chính và danh sách đầu việc (*Action Items*), cho phép sao chép 1 chạm hoặc tải file Markdown (`.md`).
- **F17 – Lịch sử họp cá nhân & Thư viện Glossary (`/dashboard.html`):** Lưu lịch sử các phiên họp kèm biên bản theo tài khoản, tạo/lưu/xóa nhiều bộ từ điển Glossary theo dự án và nạp nhanh vào Phòng họp, Dịch tài liệu, Thông dịch 1 máy.
- **F18 – Chế độ Thông dịch 1 máy 180° (`/interpreter.html`):** Giao diện chia đôi xoay ngược 180° cho hai người ngồi đối diện dùng chung 1 điện thoại (hỗ trợ 5 ngôn ngữ, tự đọc loa TTS, chọn mức kính ngữ và nạp Glossary).

### 2.4 Tài khoản, Thanh toán, Quản trị & Mobile PWA
- **F14 – Đăng nhập tài khoản, Bảo mật Server & Chống spam API:** Đăng ký/đăng nhập Email gắn gói người dùng, băm mật khẩu PBKDF2-SHA256, cookie `HttpOnly`, bắt buộc `roomToken` trên toàn bộ endpoint phòng, Rate Limit theo phút (`429`) và hạn mức ngày (`daily-quota`) theo IP/tài khoản.
- **F15 – Giao diện Mobile chuyên biệt & PWA:** Thanh điều hướng đáy màn hình (*Bottom Tab Bar*), khung video 2 cột gọn cho màn hình dọc, modal dạng *Bottom Sheet* và `manifest.json` hỗ trợ cài ra màn hình chính.
- **F20 – Google OAuth 2.0, Thanh toán VietQR & Admin Dashboard (`/admin.html`):** Đăng nhập nhanh bằng tài khoản Google, tạo đơn hàng chuyển khoản VietQR tự động kích hoạt gói Pro/Business qua Webhook, và trang quản trị theo dõi thống kê hệ thống realtime (yêu cầu `ADMIN_KEY` cấu hình qua secret).

---

## 3. Người dùng và kịch bản chính

- **Đối tượng phục vụ:** Kỹ sư IT / BrSE làm việc với đối tác Nhật–Hàn–Trung–Anh, phiên dịch viên/doanh nhân công tác cần thông dịch đối diện 1 máy, sinh viên luyện ngoại ngữ, và doanh nghiệp SME cần họp nhóm xuyên ngôn ngữ có biên bản tự động.
- **Kịch bản chính:**
  1. Người A đăng nhập (Email hoặc Google OAuth 2.0), chọn gói & ngôn ngữ nói (1 trong 5 ngôn ngữ), đặt mật khẩu nếu cần và tạo phòng (`👑 Chủ phòng`).
  2. Các thành viên vào phòng qua mã 8 ký tự, link mời trực tiếp hoặc **Danh sách phòng đang mở** (giới hạn 2/4/6 người theo gói; chủ phòng có thể khóa phòng, tắt mic hoặc mời khách ra).
  3. Các bên bật micro/camera (WebRTC P2P hoặc Daily SDK), chọn cặp ngôn ngữ Nghe/Dịch, chọn mức **Kính ngữ (`Lịch sự` / `Kính ngữ 敬語` / `Thân mật`)** và nạp **Glossary dự án** nếu cần.
  4. Cuối buổi, bấm **Biên bản AI (F16)** để sinh tóm tắt + quyết định + đầu việc (`.md`), lưu vào **Lịch sử họp (`/dashboard.html`)** hoặc xuất transcript `.txt`.
  5. Khi gặp trực tiếp ngoài đời, mở **`/interpreter.html`** đặt điện thoại giữa bàn ở chế độ xoay 180° để hai bên nói luân phiên và nghe loa đọc bản dịch.

---

## 4. Kiến trúc tổng thể

```
[Trình duyệt A (Desktop/Mobile PWA)] ──┐                        ┌── [Trình duyệt B..F (Desktop/Mobile)]
  Mic, Cam, Web Speech, OCR, 180° F2F  │                        │   Mic, Cam, Web Speech, TTS
                                       ▼                        ▼
                        [WebRTC P2P (STUN) / Daily Video SDK dự phòng]
                                       │
                                       │ WebSocket (Phụ đề, Signaling, Presence, Moderation, Plan Sync)
                                       ▼
   ┌────────────────────────────────────────────────────────────────────────────┐
   │  Bản Live: Cloudflare Workers (8 module) + Durable Objects SQLite          │
   │   • index.js (Router, Rate Limit, Daily Quota)  • room-hub.js (RoomHub DO) │
   │   • ai.js (Dịch 3 mức Keigo, Cache, Summary)    • accounts.js (Auth/OAuth) │
   │   • billing.js (VietQR + Webhook + Admin)       • lobby.js (Danh sách)     │
   │   • daily.js (Daily Video SDK)                  • utils.js (Crypto/Lang)   │
   │   • Frontend modular: room.js, room-plan.js, room-webrtc.js                │
   ├────────────────────────────────────────────────────────────────────────────┤
   │  Bản Tự chủ: Spring Boot 3 (Java 17, Gradle) + STOMP + MongoDB/Docker      │
   │   • room, speech, translation (3 mức tone), subtitle, transcript, chat     │
   │   • document, auth, video, metrics, config (RateLimitService), web         │
   └────────────────────────────────────────────────────────────────────────────┘
                                       │
                                       ▼
        [AI Pipeline đa tầng: OpenAI → Gemma 3 12B → Llama 3.3 70B → M2M100 → Google]
```

---

## 5. Luồng âm thanh, dịch thuật và phương pháp đo độ trễ

- **Hai luồng nhận dạng giọng nói:**
  - *Luồng Web Speech API (mặc định):* Nhận diện liên tục từng cụm từ (*interim* và *final*), cho phép hiển thị **bản tạm thời < 2 giây** và **bản chốt < 4 giây**.
  - *Luồng OpenAI Whisper (khi có `OPENAI_API_KEY`):* Cắt đoạn audio mỗi 3,5 giây gửi lên backend → Whisper → LLM; tổng độ trễ đầu-cuối khoảng **4–6 giây** (bao gồm 3,5 giây thu đoạn + thời gian xử lý API).
- **Chất lượng dịch & Kính ngữ:**
  - Bộ đệm `TRANSLATE_CACHE` (tối đa 200 mục) lập chỉ mục theo bộ `${src}|${dst}|${tone}|${text}` giúp phản hồi tức thì cho câu lặp lại nhưng luôn dịch mới khi đổi mức kính ngữ.
  - Bộ lọc `cleanTranslationOutput()` & `isValidTranslation()` tự động gỡ lời dẫn thừa của LLM và phát hiện trường hợp model trả về nguyên văn chưa dịch để chuyển sang tầng fallback.
- **Phương pháp đo độ trễ:** `LatencyTracker` (Spring Boot) và `computeMetrics()` (Cloudflare DO) đo thời gian xử lý từ lúc server nhận yêu cầu câu nói đến khi trả về bản dịch, tách riêng chỉ số bản tạm thời và bản đã chốt.

---

## 6. Dịch vụ bên ngoài & Chiến lược dự phòng

| Thành phần | Lựa chọn chính | Dự phòng (Fallback) | Trạng thái |
| --- | --- | --- | --- |
| Video & Audio | WebRTC P2P miễn phí | Daily Video SDK (`DAILY_API_KEY`) | Đã triển khai |
| Nhận dạng giọng nói (ASR) | Web Speech API (5 ngôn ngữ) | OpenAI Whisper (`OPENAI_API_KEY`) | Đã triển khai |
| Dịch AI ngữ cảnh & Keigo | Cloudflare Workers AI (`gemma-3-12b-it` → `llama-3.3-70b`) | OpenAI `gpt-4o-mini` → `m2m100-1.2b` → Google GTX → Offline | Đã triển khai |
| OCR ảnh & PDF | Tesseract.js (5 bộ chữ) & PDF.js (trình duyệt) | Apache PDFBox & Apache POI (Spring Boot) | Đã triển khai |
| Lưu trữ bền vững | Cloudflare Durable Objects SQLite | MongoDB 7 (Docker Compose) / In-memory | Đã triển khai |
| Xác thực & Thanh toán | Email PBKDF2 + Google OAuth 2.0 + VietQR Webhook | Chế độ khách Free 15 phút | Đã triển khai |

---

## 7. Quyết định kỹ thuật nổi bật

1. **Kiến trúc song song Cloudflare Workers + Spring Boot:** Cloudflare Workers đảm bảo bản live chạy 24/7 với độ trễ edge thấp và chi phí 0đ; Spring Boot (Gradle + MongoDB + Docker) đảm bảo khả năng triển khai nội bộ (on-premise) cho doanh nghiệp và dịch file Office lớn (`.docx`, `.xlsx`, `.pdf`).
2. **Tách module cả Backend lẫn Frontend:** Backend Worker chia 8 module độc lập (`index.js`, `room-hub.js`, `ai.js`, `accounts.js`, `billing.js`, `lobby.js`, `daily.js`, `utils.js`); Frontend phòng họp tách `room-plan.js`, `room-webrtc.js`, `room.js` giúp giảm phức tạp và dễ kiểm thử.
3. **Fallback đa tầng & Caching thông minh:** Tránh điểm lỗi đơn lẻ (SPOF) khi API key hết hạn/vượt quota, đồng thời giảm chi phí AI bằng cache theo khóa ngôn ngữ + sắc thái kính ngữ.

---

## 8. Dữ liệu, Minh bạch bên thứ ba và Bảo mật

- **Minh bạch xử lý âm thanh:** Server ứng dụng **không lưu tệp ghi âm** lên đĩa hay cơ sở dữ liệu. Âm thanh được gửi trực tiếp qua dịch vụ nhận dạng giọng nói của trình duyệt (**Web Speech API** → máy chủ Google/Apple) hoặc **OpenAI Whisper API** (nếu bật); văn bản được dịch qua **Cloudflare Workers AI** / **OpenAI API**.
- **Mật khẩu tài khoản:** Băm bằng **PBKDF2-SHA256** (10.000 vòng, salt 16 byte trên Worker) và **SHA-256 có salt** (Spring Boot), xác thực so sánh thời gian cố định (*constant-time*), phiên lưu qua cookie **`HttpOnly; SameSite=Lax; Secure`**.
- **Xác thực bắt buộc bằng Token cho MỌI phòng (cả công khai lẫn mật khẩu):** Mọi phòng chỉ cấp `roomToken` cho chủ phòng hoặc người tham gia đã vượt qua `/verify` (chưa vượt giới hạn 2/4/6 người và phòng không bị khóa). Tất cả kết nối **WebSocket `/ws`**, **`/transcript`**, **`/transcript.txt`**, **`/utterance`**, **`/audio`**, **`/chat`** và **`/summary`** đều bắt buộc có token hợp lệ (`401 Unauthorized` nếu thiếu).
- **Chống lạm dụng API & Bảo mật quản trị:**
  - Kết hợp **Rate Limit theo phút theo IP (`429`)** và **hạn mức ngày theo IP/tài khoản (`daily-quota`)** ở server cho toàn bộ endpoint AI (dịch văn bản, dịch file, AI Partner, trợ lý phòng họp, biên bản AI) — tạo phòng mới không thể vượt hạn mức.
  - Trang quản trị `/admin.html` và API `/api/admin/*` không còn khóa mặc định; bắt buộc cấu hình secret `ADMIN_KEY` trên Cloudflare/môi trường triển khai.

---

## 9. Kế hoạch & Kết quả kiểm thử (CI/CD)

- **GitHub Actions CI (`.github/workflows/ci.yml`):** Tự động chạy trên mỗi lần push/PR vào nhánh `main`:
  1. **Spring Boot JUnit 5 (`./gradlew test`) — 11/11 pass:** `LanguageDetectorTest`, `RoomServiceTest`, `SecurityAndAccountTest`, `LatencyTrackerTest`, `FeaturesF07ToF09Test`.
  2. **Kiểm tra cú pháp JavaScript (`node --check`) — 14/14 file OK:** Toàn bộ 8 module `cloudflare-worker/src/*.js`, `cloudflare-worker/public/js/*.js` và `src/main/resources/static/js/*.js`.
  3. **Cloudflare Worker Unit & Integration Test (`node --test cloudflare-worker/test/worker.test.mjs`) — 10/10 pass:**
     - Nhận diện 5 ngôn ngữ, parse Glossary, quy tắc gói.
     - Băm mật khẩu phòng SHA-256 & tài khoản PBKDF2, đọc cookie.
     - Xác thực token bắt buộc, mật khẩu băm, chặn hết giờ `403`.
     - Hạn mức ngày `daily-quota` và đăng ký/đăng nhập/nâng cấp tài khoản.
     - Biên bản cuộc họp AI `/summary` & lịch sử họp theo tài khoản.
     - Lưu/liệt kê/xóa Thư viện Glossary theo tài khoản.
     - Phòng nhóm theo gói (2/4/6 người) & chủ phòng khóa/mở khóa phòng.
     - Thanh toán VietQR tự động kích hoạt gói & Google OAuth upsert.
     - Chuẩn hóa 3 mức kính ngữ (`normalizeTone`: `casual` / `polite` / `keigo`) & tách cache dịch.

---

## 10. Rủi ro và hướng xử lý

| Mã | Rủi ro | Mức độ | Trạng thái | Hướng xử lý đã áp dụng |
| --- | --- | --- | --- | --- |
| R01 | Nhận dạng giọng nói kém khi ồn | Cao | Đang theo dõi | Màn hình kiểm tra Mic/Cam trước phòng + ô gõ nhanh song song |
| R02 | Động từ tiếng Nhật ở cuối câu gây trễ | Cao | Đã xử lý | Phụ đề 2 cấp (bản tạm <2s, bản chốt <4s) |
| R03 | Chi phí API AI vượt ngân sách | Trung bình | Đã xử lý | Cloudflare Workers AI miễn phí + cache 200 mục + dự phòng Google GTX |
| R04 | WebRTC P2P bị tường lửa công ty chặn | Trung bình | Đã xử lý | Tích hợp Daily Video SDK dự phòng 1 chạm |
| R05 | Phình to mã nguồn khi mở rộng | Trung bình | Đã xử lý | Tách 8 module Worker, 3 file JS phòng họp & package theo miền Spring Boot |
| R06 | Spam API làm hết quota AI miễn phí | Cao | Đã xử lý | Rate Limit phút theo IP (`429`), hạn mức ngày (`daily-quota`) & chặn hết giờ (`403`) |
| R07 | Lộ mật khẩu hoặc đọc trộm transcript | Cao | Đã xử lý | Băm SHA-256/PBKDF2, bắt buộc `roomToken` trên mọi phòng (cả WS, audio, transcript, summary) |
| R08 | LLM trả lời thừa lời dẫn hoặc dính cache sai kính ngữ | Trung bình | Đã xử lý | Bộ làm sạch/xác thực đầu ra LLM (`cleanTranslationOutput`/`isValidTranslation`) & khóa cache tách theo `tone` |
| R09 | Lộ secret hoặc admin key mặc định khi public repo | Cao | Đã xử lý | Gỡ fallback `jpvn-admin`, bắt buộc secret `ADMIN_KEY`, bổ sung `.gitignore` cho `.dev.vars`/`.env` |

---

## 11. Định hướng mở rộng giai đoạn tiếp theo (v4.0)

- Xuất biên bản cuộc họp trực tiếp ra **PDF / Google Docs / Notion** và gửi email tổng kết tự động cho người tham gia.
- Tích hợp **Voice Cloning / Neural TTS chất lượng cao** (OpenAI TTS / ElevenLabs) với tùy chọn tốc độ đọc và giọng nam/nữ cho gói Pro/Business.
- Hỗ trợ **SFU đa người (LiveKit / Daily Mesh-to-SFU)** tối ưu băng thông cho phòng họp nhóm trên 6 người và chia sẻ màn hình có dịch phụ đề trực tiếp trên slide.

---

## 12. Lịch sử thay đổi

| Phiên bản | Ngày | Nội dung |
| --- | --- | --- |
| 0.1 | 10/12/2026 | Bản nháp đầu tiên (khung Spring Boot Gradle, 2 ngôn ngữ Nhật–Việt, F01–F02) |
| 1.0 | 16/12/2026 | Hoàn thiện tuần 1: Phụ đề realtime (F04), triển khai live Cloudflare Workers + WebRTC + Daily (F06) |
| 2.0 | 28/12/2026 | Hoàn thiện tuần 2–3: Mở rộng 5 ngôn ngữ (F11), TTS (F05), Transcript (F07), Trợ lý (F08), Dịch tài liệu/OCR (F09), AI Partner (F10), Quản lý phòng (F12), Gói tài khoản (F13), Bảo mật Server (F14), Mobile PWA (F15) |
| 3.0 | 03/01/2027 | Ra mắt Biên bản AI (F16), Lịch sử họp & Thư viện Glossary (F17), Thông dịch 1 máy 180° (F18), Phòng nhóm 2/4/6 & Điều phối chủ phòng (F19), Google OAuth 2.0 + VietQR + Admin Dashboard (F20) |
| 3.1 | 06/01/2027 | Bổ sung Bộ chọn 3 mức Kính ngữ / Sắc thái (`Lịch sự` · `Kính ngữ 敬語` · `Thân mật`) đồng bộ Worker & Spring Boot (F21), chống spam `daily-quota`, GitHub Actions CI, dọn mã thừa và hoàn thiện bàn giao tài liệu v3.1 |
