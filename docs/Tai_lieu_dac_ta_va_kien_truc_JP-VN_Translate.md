# JP-VN Translate · Tài liệu Đặc tả và Kiến trúc Hệ thống

- **Phiên bản:** 4.0 (Full SaaS, Cloudflare D1, Phòng nhóm đa ngữ, VAD, Dịch Office JSZip, Verification Harness, Biome CI & Superpowers TDD)
- **Thời gian thực hiện:** 10/12/2026 – 06/01/2027 (4 tuần)
- **Ngày cập nhật:** 29/12/2026
- **Người thực hiện:** Nguyễn Việt Nam (Breaveluv)
- **Mã nguồn:** https://github.com/Breaveluv/VN-JPN-Trans (commit mới nhất: `6b5ab36`)
- **Bản chạy thực tế (Live):** https://vn-jpn-trans.nam-bule12.workers.dev (Version ID: `5a7ac4b6-21ce-4544-8b11-754a45cbd62f`)
- **Thiết kế UI đồng bộ:** Google Stitch (`Project ID: 14064838976380955241`, chủ đề **Hoa Anh Đào / Sakura Rose** Sáng & Tối)

---

## 1. Tổng quan

**JP-VN Translate** là nền tảng giao tiếp, biên phiên dịch đa ngôn ngữ thời gian thực và cộng tác cuộc họp bằng AI chạy trực tiếp trên trình duyệt (Desktop & Mobile PWA). Khởi đầu từ bài toán hội thoại song ngữ Nhật–Việt, hệ thống đã phát triển thành sản phẩm SaaS hoàn chỉnh hỗ trợ **5 ngôn ngữ: Tiếng Việt (`vi`), 日本語 (`ja`), English (`en`), 한국어 (`ko`), 中文 (`zh`)** và **3 mức kính ngữ/sắc thái (`casual`, `polite`, `keigo`)**, phục vụ trọn vẹn từ họp nhóm đa ngôn ngữ, thông dịch trực tiếp mặt đối mặt 180° trên 1 máy, dịch văn bản/tài liệu Office giữ nguyên bố cục, OCR ảnh, quản lý thư viện thuật ngữ đến lập biên bản cuộc họp tự động.

Mục tiêu kỹ thuật cốt lõi:
- Luồng thu âm lọc tạp âm (VAD) → nhận dạng giọng nói → dịch ngữ cảnh kèm 3 mức kính ngữ & Glossary chuẩn ranh giới từ → phát phụ đề đa ngôn ngữ theo từng người nghe chạy mượt từ đầu đến cuối.
- Độ trễ mục tiêu: **bản tạm thời < 2 giây**, **bản ổn định < 4 giây** (qua luồng Web Speech API mặc định), đo lường thực tế **P50 / P95** ngay trong phòng.
- Vận hành song song ở **2 kiến trúc đồng bộ hợp đồng API**:
  1. **Cloudflare Workers (9 module backend + 6 module frontend) + Durable Objects SQLite + Cloudflare D1 (`jpvn-translate-db`)** — bản Live 24/7, chi phí 0đ.
  2. **Spring Boot 3 (Java 17/Gradle + STOMP WebSocket + MongoDB + Docker Compose)** — bản doanh nghiệp tự triển khai (on-premise), hỗ trợ xử lý file Office/PDF dung lượng lớn.
- Đảm bảo chất lượng bằng **Verification & Eval Harness (`harness/`)**, **Biome Linter (`0` lỗi/cảnh báo)**, **Playwright E2E trình duyệt thật**, **GitHub Actions CI 3 job**, và **quy chuẩn Superpowers TDD** (`RED → Verify RED → GREEN → Verify GREEN → REFACTOR`) cố định trong `GEMINI.md` — đạt điểm **Code Health `10.0 / 10`** với **89/89 ca kiểm thử tự động PASS**.

---

## 2. Phạm vi tính năng (F01 – F28)

Toàn bộ **28/28** tính năng từ v1.0 đến v4.0 đã hoàn thành, kiểm thử tự động và triển khai đồng bộ:

### 2.1 Hội thoại, Phiên dịch thời gian thực & Kính ngữ
- **F01 – Thu âm micro & Kiểm tra thiết bị:** Tự chia đoạn âm thanh 3,5 giây, thanh sóng âm trực tiếp và màn hình kiểm tra Micro/Camera trước khi vào phòng.
- **F02 – Nhận dạng giọng nói 5 ngôn ngữ (ASR):** Tự động nhận diện 5 bộ chữ (`LanguageDetector`, phân biệt chuẩn tiếng Anh không dấu vs tiếng Việt có dấu), hỗ trợ OpenAI Whisper API và tự chuyển sang Web Speech API khi không có API key.
- **F03 – Dịch thuật AI theo ngữ cảnh IT & công sở:** Prompt chuyên biệt cho cặp Nhật–Việt (kính ngữ, phiên âm Romaji tên riêng, thuật ngữ IT) và prompt đa ngữ 5 ngôn ngữ; có bộ nhớ đệm `TRANSLATE_CACHE` (200 mục tách theo `tone`), bộ làm sạch đầu ra `cleanTranslationOutput()` (gỡ markdown fence, lời dẫn thừa, ngoặc kép bọc ngoài) và `same-lang` short-circuit đồng bộ ở cả Worker lẫn Spring Boot.
- **F04 – Phụ đề song ngữ thời gian thực 2 cấp:** Hiển thị bản tạm thời và bản đã chốt, tối ưu câu tạm thời chỉ dịch 1 ngôn ngữ đích chính để giữ độ trễ < 2 giây; đồng bộ tức thời qua WebSocket/STOMP, có bảng đo độ trễ trực tiếp kèm P50/P95.
- **F05 – Đọc bản dịch bằng giọng nói (TTS):** Web Speech Synthesis cho cả 5 ngôn ngữ (`vi-VN`, `ja-JP`, `en-US`, `ko-KR`, `zh-CN`) và hỗ trợ nâng cấp **Neural TTS (`/api/tts`)** qua OpenAI TTS với fallback trình duyệt tự động.
- **F21 – Bộ chọn 3 mức Kính ngữ / Sắc thái (Keigo Selector):** Chuyển đổi trực tiếp giữa **Lịch sự (`polite` — `です・ます` / `해요체`)**, **Kính ngữ công sở (`keigo` / alias `formal` — `敬語` / `합쇼체` / `商务敬语`)** và **Thân mật (`casual` — `タメ口` / `반말` / `日常口语`)** cho đủ **5 ngôn ngữ** trên Dịch văn bản/Tài liệu, Phòng họp trực tiếp, Thông dịch 1 máy 180° và Nói chuyện với AI (đồng bộ cả Worker lẫn Spring Boot).

### 2.2 Phòng họp nhóm, Lưu trữ & Quản lý gói
- **F06 – Phòng họp Video đa phía:** WebRTC P2P miễn phí (gộp track video/audio, xử lý glare rollback, chia sẻ màn hình) kết hợp Daily Video SDK dự phòng 1 chạm khi gặp tường lửa NAT.
- **F07 – Lưu bền vững & Xuất bản ghi (`.txt`, `.srt`, `.vtt`):** Lưu transcript song ngữ vào Cloudflare Durable Objects SQLite (bản live) và MongoDB (bản Spring Boot), cho tải file `.txt`, `.srt`, `.vtt` có xác thực token.
- **F11 – Mở rộng đa ngôn ngữ (VN / JP / EN / KR / CN):** Bộ chọn nhanh dạng thẻ (*Language Chips*), chọn tự do cặp ngôn ngữ **Nghe → Dịch sang** ngay trong phòng họp.
- **F12 – Quản lý phòng họp nâng cao:** Danh sách phòng đang mở (*Lobby* tự dọn phòng hết hạn), đặt mật khẩu tùy chọn (băm SHA-256 có salt), huy hiệu **`👑 Chủ phòng`**, hộp thoại xác nhận cho chủ phòng chọn **Tạm rời đi** (`keepOpen`) hay **Đóng phòng hẳn** (`closeRoom`) và cho phép chủ phòng quay lại không bị báo phòng đầy.
- **F13 – Giới hạn thời lượng họp & Nâng cấp gói:** Đồng hồ đếm ngược thời gian họp theo gói (**Free: 15 phút**, **Pro: 60 phút**, **Business: 240 phút**), cảnh báo trước 2 phút và thanh toán nâng cấp **VietQR trực tiếp ngay trong phòng** không ngắt cuộc gọi.
- **F19 – Phòng họp nhóm theo gói & Điều phối chủ phòng:** Mở rộng sĩ số theo gói (**Free: 2 người · Pro: 4 người · Business: 6 người**) kèm hộp thoại cảnh báo khi phòng đầy; bộ quyền chủ phòng (**Khóa/Mở khóa phòng**, **Tắt micro khách**, **Mời khách ra — thu hồi `joinTokens` ngay lập tức**).
- **F25 – Phòng họp nhóm đa ngôn ngữ, VAD lọc ồn & Dịch Office giữ bố cục:** Dịch song song theo ngôn ngữ riêng của từng người nghe trong phòng (`/recipient-langs`), bộ lọc tạp âm **VAD** (*Voice Activity Detection* trong `room-asr.js`), xuất phụ đề `.srt`/`.vtt`, Neural TTS (`/api/tts`), dịch file `.docx`/`.xlsx` giữ nguyên bố cục bằng **JSZip** ngay trên trình duyệt (`office-translate.js`) và **Service Worker (`sw.js`)** hỗ trợ PWA offline.

### 2.3 Trợ lý AI, Biên bản họp, Thông dịch 180° & Tài liệu
- **F08 – Trợ lý giải thích song ngữ trong phòng:** Giữ ngữ cảnh 8 câu gần nhất, bấm vào bất kỳ dòng phụ đề nào để hỏi ngữ pháp/Keigo; giới hạn 20 lượt/phòng kèm hạn mức ngày ở server và bộ lọc nội dung đa ngữ (`\bbomb?\b`, từ độc hại).
- **F09 – Dịch văn bản, Tài liệu & OCR ảnh:** Dán đoạn text dịch nhanh (xử lý **song song có giới hạn concurrency 4 luồng** giúp tăng tốc 3–4 lần cho tài liệu dài), dịch file `.txt/.csv/.md/.docx/.xlsx/.pdf`, dán trực tiếp ảnh `Ctrl+V` hoặc tải ảnh OCR (Tesseract.js 5 bộ chữ) và áp dụng bảng thuật ngữ riêng (*Glossary*).
- **F10 – Luyện hội thoại trực tiếp với AI (AI Partner):** Thực hành nói đủ **5 ngôn ngữ × 3 mức kính ngữ** theo 5 tình huống (Đồng nghiệp IT, Phỏng vấn, Đối tác khách hàng, Đời thường, Du lịch/Công tác) đồng bộ ở cả Worker (`converseWithAi`) và Spring Boot (`AiConversationService`), kèm mẹo ngữ pháp.
- **F16 – Biên bản cuộc họp AI (AI Meeting Minutes):** Tạo biên bản tự động gồm tóm tắt nội dung, quyết định chính và bảng đầu việc (*Action Items*), cho phép sao chép 1 chạm, tải Markdown (`.md`) hoặc xuất **PDF in ấn (`pdf-export.js`)**.
- **F17 – Lịch sử họp cá nhân & Thư viện Glossary (`/dashboard.html` & `/api/me/glossaries`):** Lưu lịch sử phiên họp kèm biên bản trên **Cloudflare D1**; quản lý CRUD thư viện Glossary cô lập theo tài khoản trên cả Worker lẫn Spring Boot (`UserGlossaryController`) và nạp nhanh vào Phòng họp, Dịch tài liệu, Thông dịch 1 máy.
- **F18 – Chế độ Thông dịch 1 máy 180° (`/interpreter.html`):** Giao diện chia đôi xoay ngược 180° cho hai người ngồi đối diện dùng chung 1 điện thoại (5 ngôn ngữ, tự đọc loa TTS, 3 mức kính ngữ và Glossary).

### 2.4 Tài khoản, Thanh toán, Quản trị, Hạ tầng D1 & Chất lượng kỹ thuật
- **F14 – Đăng nhập tài khoản, Bảo mật Server & Chống spam API:** Đăng ký/đăng nhập Email (PBKDF2-SHA256 100.000 vòng trên Spring Boot / 10.000 vòng trên Worker, cookie `HttpOnly; SameSite=Lax; Secure`), chống spam ký tự lặp (`validateAiText`), Rate Limit theo phút (`429`) và hạn mức ngày (`daily-quota`) theo IP/tài khoản.
- **F15 & F22 – Giao diện Sakura Rose (Sáng/Tối), Mobile PWA & Tiện ích phòng họp:** Chủ đề **Hoa Anh Đào (Sakura Rose)** Sáng/Tối mặc định đồng bộ 9 trang & Google Stitch, thanh điều hướng đáy 5 mục + Bottom Sheet trên Mobile, chia sẻ màn hình, dán ảnh OCR, xuất biên bản PDF và hiển thị P50/P95 realtime.
- **F20 – Google OAuth 2.0, Thanh toán VietQR & Admin Dashboard (`/admin.html`):** Đăng nhập 1 chạm Google OAuth 2.0 (kiểm tra `state` chống CSRF & `verified_email`), đơn hàng chuyển khoản VietQR tự động kích hoạt gói qua Webhook (kiểm tra chữ ký bí mật, số tiền, idempotency), và Admin Dashboard hỗ trợ đăng nhập bằng tài khoản `ADMIN_EMAILS` hoặc `ADMIN_KEY`, có nút đóng phòng cưỡng bức realtime.
- **F23 – Kiểm toán & Gia cố Bảo mật toàn diện:** Khắc phục toàn bộ phát hiện từ `security-audit`: STOMP `ChannelInterceptor` xác thực `X-Room-Token` & chặn client gửi thẳng `/topic/**`, thu hồi token ngay khi kick khách, khách rời không đóng phòng chủ, chuyển tiếp `x-room-token` ở `/verify`, gắn đầy đủ **HTTP Security Headers** tại cả Worker (`withSecurityHeaders`) và Edge Assets (`public/_headers`: `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `X-Frame-Options: SAMEORIGIN`, `Permissions-Policy`).
- **F24 – Cloudflare D1 SQLite & DO `alarm()` tự dọn rác:** Chuyển kho dữ liệu chính sang **Cloudflare D1** (`jpvn-translate-db`, APAC, `migrations/0001_init.sql`, truy vấn 100% tham số hóa `? + .bind()`), tự động backfill không gián đoạn tài khoản/lịch sử/Glossary cũ từ DO `__USERS__`, dọn phiên hết hạn (Session GC) và dùng Durable Object `alarm()` tự đóng phòng quá giờ & giải phóng storage sau 24 giờ.
- **F26 – Verification & Eval Harness + Tách module Frontend:** Xây dựng hệ thống kiểm chứng `harness/` (13 Static Guardrails, 30 Eval cases trong `cases.jsonl`, Live Production Smoke); bổ sung `AbortSignal.timeout` cho 100% external `fetch()`; tách gọn `room.js` (889 dòng + `room-asr.js`, `room-webrtc.js`, `room-plan.js`) và `subtitles.js` Spring Boot (từ 1.313 xuống 505 dòng + `spring-asr.js`, `spring-rtc.js`, `spring-plan.js`).
- **F27 – Playwright E2E trình duyệt thật & Biome Linter CI:** 5 kịch bản E2E chạy trên Chromium thật (`app.spec.mjs`), cài **Biome 2.6.12** (`biome.json`, `--error-on-warnings`, `0` lỗi/cảnh báo trên 33 file) gắn vào cả Harness và GitHub Actions CI, dọn sạch toàn bộ `UNUSED_EXPORT`, đạt **Code Health `10.0 / 10`**.
- **F28 – Quy chuẩn Superpowers TDD toàn dự án & Đồng bộ `GlossaryProcessor`:** Cố định quy trình TDD trong `GEMINI.md`; chuẩn hóa bộ xử lý Glossary đa ngôn ngữ (ranh giới từ Latin không làm hỏng `"email"`/`"daily"`, khớp CJK liền mạch, khôi phục placeholder không phân biệt hoa/thường & an toàn ký tự `$`/`\`) đồng bộ giữa Worker và Spring Boot.

---

## 3. Người dùng và kịch bản chính

- **Đối tượng phục vụ:** Kỹ sư IT / BrSE làm việc với đối tác Nhật–Hàn–Trung–Anh, phiên dịch viên/doanh nhân công tác cần thông dịch đối diện 1 máy, sinh viên luyện ngoại ngữ 5 ngôn ngữ, và doanh nghiệp SME cần họp nhóm xuyên ngôn ngữ có biên bản tự động.
- **Kịch bản chính:**
  1. Người A đăng nhập (Email hoặc Google OAuth 2.0), chọn gói & ngôn ngữ nói (1 trong 5 ngôn ngữ), đặt mật khẩu nếu cần và tạo phòng (`👑 Chủ phòng`).
  2. Các thành viên vào phòng qua mã 8 ký tự, link mời trực tiếp hoặc **Danh sách phòng đang mở** (giới hạn 2/4/6 người theo gói; chủ phòng có thể khóa phòng, tắt mic, mời khách ra hoặc chọn tạm rời/đóng phòng).
  3. Các bên bật micro/camera (WebRTC P2P + chia sẻ màn hình hoặc Daily SDK), mỗi người chọn ngôn ngữ muốn nghe, mức **Kính ngữ (`Lịch sự` / `Kính ngữ 敬語` / `Thân mật`)** và nạp **Glossary dự án** (đồng bộ qua `/api/me/glossaries`).
  4. Cuối buổi, bấm **Biên bản AI (F16)** để sinh tóm tắt + quyết định + bảng đầu việc (`.md` / **PDF**), lưu tự động vào **Lịch sử họp trên D1 (`/dashboard.html`)** hoặc xuất phụ đề `.txt` / `.srt` / `.vtt`.
  5. Khi gặp trực tiếp ngoài đời, mở **`/interpreter.html`** (hoạt động cả PWA Mobile) đặt điện thoại giữa bàn ở chế độ xoay 180° để hai bên nói luân phiên và nghe loa đọc bản dịch.

---

## 4. Kiến trúc tổng thể

```
[Trình duyệt A (Desktop/Mobile PWA · sw.js)] ──┐               ┌── [Trình duyệt B..F (Desktop/Mobile)]
  Mic (VAD), Cam, Screen, OCR, JSZip, 180°     │               │   Mic, Cam, Web Speech, TTS/Neural TTS
                                               ▼               ▼
                           [WebRTC P2P (STUN) / Daily Video SDK dự phòng]
                                               │
                                               │ WebSocket / STOMP (Phụ đề đa ngữ, Signaling, Presence, Moderation)
                                               ▼
 ┌───────────────────────────────────────────────────────────────────────────────────────────────────┐
 │  Bản Live: Cloudflare Workers (9 module) + Durable Objects SQLite + Cloudflare D1 + Edge _headers │
 │   • index.js (Router, Security Headers, Concurrency Pool)  • room-hub.js (RoomHub DO + alarm())   │
 │   • ai.js (5 ngôn ngữ × 3 kính ngữ, Cache, Summary, TTS)   • accounts.js (Auth/OAuth + D1 backfill)│
 │   • d1-store.js (D1 SQLite 100% parameterized + Session GC) • billing.js (VietQR + Webhook)       │
 │   • lobby.js (Lobby DO + TTL) • daily.js (Daily SDK) • utils.js (Crypto, Lang, Blocklist, Limits) │
 │   • Frontend modular: room.js (889 LOC), room-asr.js, room-webrtc.js, room-plan.js,               │
 │     office-translate.js (JSZip .docx/.xlsx), pdf-export.js, theme.js                              │
 ├───────────────────────────────────────────────────────────────────────────────────────────────────┤
 │  Bản Tự chủ: Spring Boot 3 (Java 17, Gradle) + STOMP Interceptor + MongoDB/Docker                 │
 │   • translation (TranslationService + GlossaryProcessor), document (POI/PDFBox), subtitle, room,  │
 │     speech, transcript, chat (ChatbotService + AiConversationService 5-lang), auth (Glossaries),  │
 │     video, metrics, config (WebSocketConfig STOMP guard + RateLimitService), web                  │
 │   • Frontend modular: subtitles.js (505 LOC), spring-asr.js, spring-rtc.js, spring-plan.js        │
 └───────────────────────────────────────────────────────────────────────────────────────────────────┘
                                               │
                                               ▼
       [AI Pipeline đa tầng: OpenAI → Gemma 3 12B → Llama 3.3 70B → M2M100 → Google GTX → Offline]
                                               │
                                               ▼
    [Quality Gate: Biome 2.6.12 · Verification & Eval Harness (13 Guardrails, 30 Evals) · CI 3 Jobs]
```

---

## 5. Luồng âm thanh, dịch thuật và phương pháp đo độ trễ

- **Hai luồng nhận dạng giọng nói & lọc tạp âm VAD:**
  - *Luồng Web Speech API (mặc định):* Nhận diện liên tục từng cụm từ (*interim* và *final*); câu tạm thời chỉ dịch 1 ngôn ngữ đích chính để đảm bảo **bản tạm thời < 2 giây** và **bản chốt < 4 giây**.
  - *Luồng OpenAI Whisper (khi có `OPENAI_API_KEY`):* Kết hợp **VAD** (*Voice Activity Detection*) trong `room-asr.js` để bỏ qua các đoạn im lặng/nhiễu nền trước khi gửi đoạn 3,5 giây lên backend → Whisper → LLM, giảm gọi API thừa và cắt độ trễ trung bình.
- **Chất lượng dịch, Kính ngữ 5 ngôn ngữ & Glossary an toàn:**
  - Bộ đệm `TRANSLATE_CACHE` (tối đa 200 mục) lập chỉ mục theo `${src}|${dst}|${tone}|${text}` giúp phản hồi tức thì cho câu lặp lại và không dính cache khi đổi kính ngữ.
  - `GlossaryProcessor` (Spring Boot) và `translateSegmentWithGlossary()` (Worker) sắp xếp cụm dài trước, dùng ranh giới từ Latin `(?<![A-Za-z0-9_])...(?![A-Za-z0-9_])` (chống hỏng chữ `"email"`, `"daily"` khi có từ `"AI"`), khớp CJK liền mạch và khôi phục placeholder không phân biệt hoa/thường (`__gloss_0__`) an toàn với ký tự `$` và `\`.
  - Dịch văn bản dài (`/api/translate/text`) xử lý **song song theo pool concurrency 4 luồng** và mọi `fetch()` ra ngoài đều có `AbortSignal.timeout`.
- **Phương pháp đo độ trễ:** `LatencyTracker` (Spring Boot) và `computeMetrics()` (Cloudflare DO) ghi nhận độ trễ thực tế kèm phân vị **P50 / P95** tách riêng bản tạm thời và bản chốt.

---

## 6. Dịch vụ bên ngoài & Chiến lược dự phòng

| Thành phần | Lựa chọn chính | Dự phòng (Fallback) | Trạng thái |
| --- | --- | --- | --- |
| Video, Audio & Chia sẻ màn hình | WebRTC P2P miễn phí (`room-webrtc.js`) | Daily Video SDK (`DAILY_API_KEY`) | Đã triển khai |
| Nhận dạng giọng nói (ASR) | Web Speech API (5 ngôn ngữ) + VAD | OpenAI Whisper (`OPENAI_API_KEY`) | Đã triển khai |
| Dịch AI ngữ cảnh & 3 Kính ngữ | Cloudflare Workers AI (`gemma-3-12b-it` → `llama-3.3-70b`) | OpenAI `gpt-4o-mini` → `m2m100-1.2b` → Google GTX → Offline | Đã triển khai |
| Giọng nói (TTS) | Web Speech Synthesis (5 ngôn ngữ) | Neural TTS (`/api/tts` qua OpenAI `tts-1`) | Đã triển khai |
| Dịch tài liệu Office, PDF & OCR | JSZip (`.docx`/`.xlsx`), Tesseract.js (OCR 5 bộ chữ), PDF.js | Apache POI & Apache PDFBox (Spring Boot) | Đã triển khai |
| Lưu trữ bền vững | Cloudflare D1 (`jpvn-translate-db`) + Durable Objects SQLite | MongoDB 7 (Docker Compose) / In-memory | Đã triển khai |
| Xác thực & Thanh toán | Email PBKDF2 + Google OAuth 2.0 + VietQR Webhook | Chế độ khách Free 15 phút | Đã triển khai |

---

## 7. Quyết định kỹ thuật nổi bật

1. **Kiến trúc song song Cloudflare Workers + D1 & Spring Boot:** Cloudflare Workers + D1 đảm bảo bản live chạy 24/7 trên edge với độ trễ thấp, lưu trữ bền vững và chi phí 0đ; Spring Boot (Gradle + MongoDB + Docker) đảm bảo triển khai nội bộ doanh nghiệp và đồng bộ 100% hợp đồng API (`/api/me/glossaries`, `/api/ai/converse`, 5 ngôn ngữ × 3 kính ngữ).
2. **Tách module gọn nhẹ cả Backend lẫn Frontend:** Backend Worker chia 9 module độc lập (`index.js`, `room-hub.js`, `ai.js`, `accounts.js`, `d1-store.js`, `billing.js`, `lobby.js`, `daily.js`, `utils.js`); Frontend phòng họp tách `room.js` (`889` dòng), `room-asr.js`, `room-webrtc.js`, `room-plan.js` và Spring Boot tách `subtitles.js` (`505` dòng), `spring-asr.js`, `spring-rtc.js`, `spring-plan.js` — được khóa ngưỡng `<= 900` dòng tự động bởi Harness Guardrail #12.
3. **Di chuyển dữ liệu D1 không gián đoạn & Tự dọn rác:** Khi bật D1, tài khoản/lịch sử/Glossary cũ nằm trên DO `__USERS__` tự động backfill sang D1 lúc đăng nhập; phiên hết hạn được dọn bằng Session GC và phòng hết giờ được dọn sạch storage sau 24h qua DO `alarm()`.
4. **Phát triển theo Superpowers TDD & Verification Harness:** Mọi thay đổi mã nguồn đi qua chu trình `RED → Verify RED → GREEN → Verify GREEN → REFACTOR` và cổng kiểm soát tự động `harness/` + Biome + Playwright E2E.

---

## 8. Dữ liệu, Minh bạch bên thứ ba và Bảo mật

- **Minh bạch xử lý âm thanh:** Server ứng dụng **không lưu tệp ghi âm** lên đĩa hay cơ sở dữ liệu. Âm thanh được gửi trực tiếp qua Web Speech API của trình duyệt hoặc OpenAI Whisper API (nếu bật); văn bản được dịch qua Cloudflare Workers AI / OpenAI API.
- **Mật khẩu & Phiên đăng nhập:** Băm mật khẩu bằng **PBKDF2-SHA256** (100.000 vòng trên Spring Boot, 10.000 vòng trên Worker, salt 16 byte), so sánh thời gian cố định (`safeEqual` / `MessageDigest.isEqual`), cookie **`HttpOnly; SameSite=Lax; Secure`**, toàn bộ câu SQL D1 dùng tham số hóa `? + .bind()` (chống SQL Injection 100%).
- **Xác thực bắt buộc bằng Token trên cả HTTP & WebSocket/STOMP:**
  - Worker & Spring Boot (`WebSocketConfig` STOMP `ChannelInterceptor`) bắt buộc `X-Room-Token` hợp lệ trên mọi endpoint phòng (`/ws`, `/transcript`, `/utterance`, `/audio`, `/chat`, `/summary`, `/daily`, `/metrics`) và chặn client gửi thẳng vào `/topic/**`.
  - Chủ phòng kick khách lập tức thu hồi `joinTokens`; khách rời không thể đóng phòng của chủ; endpoint `/verify` chuyển tiếp đầy đủ `x-room-token` cho chủ phòng quay lại.
- **HTTP Security Headers tại Edge & Worker:** Cả `withSecurityHeaders()` trong `index.js` và `cloudflare-worker/public/_headers` đều gắn `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: SAMEORIGIN` và `Permissions-Policy`.
- **Bảo mật Thanh toán, Quản trị & Phụ thuộc:** Webhook VietQR xác thực `BILLING_WEBHOOK_SECRET`, kiểm tra khớp số tiền & idempotency; `/admin.html` bắt buộc `ADMIN_KEY` hoặc tài khoản trong `ADMIN_EMAILS` (không có khóa mặc định); `npm audit --audit-level=low` đạt **0 lỗ hổng**; quét bí mật trên **74 file mã nguồn** đạt **0 rò rỉ**.

---

## 9. Kế hoạch & Kết quả kiểm thử (TDD · Harness · CI/CD)

Toàn bộ hệ thống kiểm thử tự động đạt **89/89 ca PASS (100%)** và **Code Health `10.0 / 10`** (đo bằng 4 công cụ thực tế: Typecheck/Compile `10/10`, Biome Lint `10/10`, Tests `10/10`, Dead code `10/10`):

- **GitHub Actions CI (`.github/workflows/ci.yml`) — 3 job tự động trên mỗi push/PR vào `main`:**
  1. **`Java 17 · Gradle Test` (`./gradlew test --rerun-tasks`) — 29/29 PASS (7 test suite):**
     - `ToneAndGlossaryTddTest` (**13/13**): 3 mức kính ngữ × 5 ngôn ngữ, `cleanTranslationOutput`, `same-lang`, `GlossaryProcessor` (ranh giới từ Latin/CJK/placeholder `$` & `\`), `DocumentTranslationService`, `SubtitlePipelineService`, `SubtitleApiController`, `UserGlossaryController` (`/api/me/glossaries`), `AiConversationService` & `AiConversationController`.
     - `WebSocketAndControllerSecurityTest` (**4/4**): STOMP `ChannelInterceptor` & MockMvc cho `AuthController`, `SubtitleApiController`, `DocumentController`, `RoomController`.
     - `SecurityAndAccountTest` (**6/6**), `FeaturesF07ToF09Test` (**3/3**), `LanguageDetectorTest` (**1/1**), `LatencyTrackerTest` (**1/1**), `RoomServiceTest` (**1/1**).
  2. **`Node 22 · Biome Lint, Worker Unit & Harness Strict`:**
     - **Biome Linter (`npm run lint`, `--error-on-warnings`):** **0 lỗi, 0 cảnh báo** trên **33 file** (`biome.json`).
     - **Static Guardrails (`harness/gates/static-guardrails.mjs`):** **13/13 PASS** (cú pháp 30 file JS/MJS, 17 trang HTML inline script, quét bí mật 74 file, 5 ngôn ngữ & 3 kính ngữ, D1 SQL tham số hóa, cache-busting `?v=`, forward `x-room-token`, `AbortSignal.timeout`, concurrency dịch văn bản, D1 Session GC, HTTP Security Headers, kích thước `room.js` & `subtitles.js <= 900` dòng, Biome Lint).
     - **AI & Contract Eval Dataset (`harness/evals/cases.jsonl` + `runner.mjs`):** **30/30 PASS (100%)**, bao gồm kiểm thử hành vi thật D1 legacy backfill trên `node:sqlite`.
     - **Cloudflare Worker Unit Tests (`cloudflare-worker/test/worker.test.mjs`):** **25/25 PASS** (phủ đầy đủ `utils.js`, `room-hub.js`, `ai.js`, `accounts.js`, `d1-store.js`, `billing.js`, `lobby.js`, `daily.js`, `index.js` router webhook & `converseWithAi` 5 ngôn ngữ × 3 kính ngữ).
  3. **`Playwright · Real Browser E2E` (`cloudflare-worker/e2e/app.spec.mjs`) — 5/5 PASS (Chromium thật, 0 `pageerror`):**
     - Trang chủ, giao diện Sáng/Tối Sakura Rose, PWA assets (`manifest.json`, `sw.js`), đăng ký/đăng nhập/nâng cấp gói.
     - Phòng họp 2 tab (Chủ phòng + Khách): mật khẩu, WebSocket phụ đề, khóa phòng, xuất `.srt`/`.vtt` và khách rời không đóng phòng chủ.
     - Kiểm tra 5 trang phụ (`/interpreter.html`, `/ai-chat.html`, `/documents.html`, `/dashboard.html`, `/admin.html`) không lỗi JS.
     - Biên bản AI (`#summaryAiBtn`), Chủ phòng Kick khách (thu hồi token trả `401`) và quản lý Glossary CRUD trên Dashboard (lưu D1).
     - Upload & dịch file Word (`.docx`) giữ nguyên bố cục qua JSZip trên `documents.html`.
- **Live Production Smoke (`harness/run-harness.mjs --strict --live`):** **7/7 endpoint HTTP 200 OK** với đủ HTTP Security Headers (`nosniff: true`, `referrerPolicy: true`, `frameOptions: true`).

---

## 10. Rủi ro và hướng xử lý

| Mã | Rủi ro | Mức độ | Trạng thái | Hướng xử lý đã áp dụng |
| --- | --- | --- | --- | --- |
| R01 | Nhận dạng giọng nói kém khi có tiếng ồn hoặc nói nhanh | Cao | Đã xử lý | Tích hợp bộ lọc tạp âm **VAD** trong `room-asr.js`, màn hình kiểm tra Mic/Cam trước phòng và ô gõ nhanh song song |
| R02 | Động từ tiếng Nhật ở cuối câu làm tăng độ trễ bản dịch hoàn chỉnh | Cao | Đã xử lý | Phụ đề 2 cấp (bản tạm <2s chỉ dịch 1 ngôn ngữ chính, bản chốt <4s) và đo thực tế P50/P95 |
| R03 | Chi phí API AI vượt ngân sách | Trung bình | Đã xử lý | Cloudflare Workers AI miễn phí + cache 200 mục + dự phòng Google GTX + VAD giảm gửi đoạn im lặng |
| R04 | WebRTC P2P bị tường lửa công ty chặn | Trung bình | Đã xử lý | Tích hợp Daily Video SDK dự phòng 1 chạm (cấu hình sĩ số theo gói 2/4/6 & thời lượng 4 giờ) |
| R05 | Phình to mã nguồn khi mở rộng | Trung bình | Đã xử lý | Tách 9 module Worker, tách `room.js` (889 dòng) & `subtitles.js` (505 dòng), khóa tự động bằng Guardrail #12 & Biome Linter |
| R06 | Spam API làm hết quota AI miễn phí | Cao | Đã xử lý | Rate Limit phút theo IP (`429`), hạn mức ngày (`daily-quota`), `validateAiText` chống spam ký tự lặp & chặn hết giờ (`403`) |
| R07 | Lộ mật khẩu, đọc trộm transcript hoặc truy cập trái phép WebSocket | Cao | Đã xử lý | Băm PBKDF2/SHA-256, bắt buộc `roomToken` trên HTTP/WS, STOMP `ChannelInterceptor` chặn gửi thẳng `/topic/**`, kick thu hồi token tức thì |
| R08 | LLM trả lời thừa lời dẫn hoặc dính cache sai kính ngữ | Trung bình | Đã xử lý | `cleanTranslationOutput`/`isValidTranslation` đồng bộ cả Worker & Spring Boot, tách khóa cache theo `tone` |
| R09 | Lộ secret hoặc admin key mặc định khi public repo | Cao | Đã xử lý | Gỡ fallback `jpvn-admin`, bắt buộc secret `ADMIN_KEY`/`ADMIN_EMAILS`, quét bí mật 74 file trong Harness (`0` rò rỉ) |
| R10 | Gian lận nâng cấp gói hoặc thanh toán webhook lặp (replay) | Cao | Đã xử lý | Xác thực `BILLING_WEBHOOK_SECRET`, kiểm tra khớp số tiền & idempotency trong D1/DO, chặn tự nâng gói trên client |
| R11 | Phình dữ liệu lưu trữ Durable Objects & bảng phiên D1 theo thời gian | Trung bình | Đã xử lý | DO `alarm()` tự đóng phòng hết giờ & xóa storage sau 24h; D1 Session GC tự dọn phiên hết hạn |
| R12 | Glossary cắt ngang từ Latin (`"AI"` làm hỏng `"email"`/`"daily"`) hoặc lọt từ lọc tiếng Anh (`"bomb"`) | Trung bình | Đã xử lý | Áp dụng ranh giới từ Latin + khớp CJK liền mạch + khôi phục placeholder an toàn `$`/`\` và sửa regex lọc `\bbomb?\b` bằng TDD |
| R13 | Lệch bản deploy production, thiếu Security Headers trên static assets hoặc hồi quy giao diện | Cao | Đã xử lý | Thêm `cloudflare-worker/public/_headers`, Harness Live Production Smoke 7 endpoint & 5 kịch bản Playwright E2E Chrome thật |

---

## 11. Định hướng mở rộng giai đoạn tiếp theo (v4.1 / v5.0)

- Tích hợp **SFU đa người (LiveKit / Cloudflare RealtimeKit)** tối ưu băng thông cho phòng họp nhóm trên 6 người và dịch trực tiếp nội dung slide khi chia sẻ màn hình.
- Xuất biên bản cuộc họp trực tiếp sang **Google Docs / Notion** và gửi email tổng kết tự động cho danh sách người tham gia.
- Tách nốt các khối `<script>` inline trong `index.html` / `documents.html` / `join.html` ra file JS riêng để bật `Content-Security-Policy: script-src 'self'` nghiêm ngặt không cần `unsafe-inline`.

---

## 12. Lịch sử thay đổi

| Phiên bản | Ngày | Commit | Nội dung |
| --- | --- | --- | --- |
| 0.1 | 10/12/2026 | — | Bản nháp đầu tiên (khung Spring Boot Gradle, 2 ngôn ngữ Nhật–Việt, F01–F02) |
| 1.0 | 16/12/2026 | — | Hoàn thiện tuần 1: Phụ đề realtime (F04), triển khai live Cloudflare Workers + WebRTC + Daily (F06) |
| 2.0 | 28/12/2026 | `4af68b0` | Mở rộng 5 ngôn ngữ (F11), TTS (F05), Transcript (F07), Trợ lý (F08), Dịch tài liệu/OCR (F09), AI Partner (F10), Quản lý phòng (F12), Gói tài khoản (F13), Bảo mật Server (F14), Mobile PWA (F15) |
| 3.0 | 11/12/2026 | `914bbbc` | Biên bản AI (F16), Lịch sử họp & Glossary (F17), Thông dịch 180° (F18), Phòng nhóm 2/4/6 & Chủ phòng (F19), Google OAuth + VietQR + Admin (F20) |
| 3.1 | 12/12/2026 | `17edf3f` | Bộ chọn 3 mức Kính ngữ / Sắc thái (`casual` · `polite` · `keigo` - F21), chống spam `daily-quota`, GitHub Actions CI |
| 3.2 | 14/12/2026 | `0340bfe`..`d3e0aae` | Chia sẻ màn hình, dán ảnh OCR, xuất PDF, đo P50/P95, xác minh chủ phòng tạm rời/đóng, giao diện Hoa Anh Đào Sáng/Tối & Mobile Bottom Sheet (F22) |
| 3.5 | 20–24/12/2026 | `16fa5f7`..`97e57bf` | Kiểm toán & vá bảo mật toàn diện (F23), tích hợp Cloudflare D1 + DO `alarm()` (F24), phòng nhóm đa ngôn ngữ, VAD, `.srt`/`.vtt`, Neural TTS, dịch `.docx`/`.xlsx` JSZip, PWA `sw.js` & Playwright E2E (F25) |
| 3.8 | 28/12/2026 | `5ad53fb`..`e832c8e` | Verification & Eval Harness (`13` guardrails, `30` evals), Biome Linter (`0` lỗi/cảnh báo), edge `_headers`, tách module `room.js` & `subtitles.js`, mở rộng STOMP/MockMvc & 5 ca E2E Playwright (F26–F27) |
| **4.0** | **28–29/12/2026** | **`6b5ab36`** | **Áp dụng Superpowers TDD toàn dự án (`GEMINI.md`), đồng bộ `GlossaryProcessor`, `/api/me/glossaries` và 5 ngôn ngữ × 3 kính ngữ cho cả Spring Boot & Worker (`89/89` ca test PASS, Code Health `10.0/10`), deploy live v4.0 (`5a7ac4b6`) & cập nhật tài liệu đặc tả + Excel tiến độ (F28)** |
