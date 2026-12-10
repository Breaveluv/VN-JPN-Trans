# JP-VN Translate / 日越翻訳

Hệ thống hỗ trợ hội thoại trực tiếp **Nhật ↔ Việt** theo thời gian thực trên trình duyệt, tích hợp nhận dạng giọng nói, dịch song ngữ hai cấp (bản tạm thời `< 2 giây`, bản ổn định `< 4 giây`), truyền video/âm thanh 2 phía, đọc bản dịch (TTS), lưu/xuất bản ghi, trợ lý giải thích song ngữ và dịch tài liệu đối tác.

- **Demo Online (Cloudflare Workers):** https://vn-jpn-trans.nam-bule12.workers.dev
- **Mã nguồn (GitHub):** https://github.com/Breaveluv/VN-JPN-Trans

---

## Tính năng đã hoàn thiện (F01 – F09)

| Mã | Tính năng | Chi tiết triển khai |
| --- | --- | --- |
| **F01** | Ghi nhận giọng nói từ micro | Ghi âm liên tục trên trình duyệt (`MediaRecorder` chia đoạn 3,5 giây) kèm kiểm tra Micro/Camera và thanh sóng âm thời gian thực trước khi vào phòng |
| **F02** | Nhận dạng giọng nói VI & JA | Hỗ trợ **OpenAI Whisper API** (`whisper-1`, tự nhận ngôn ngữ) và tự động dự phòng sang **Web Speech API** miễn phí trên trình duyệt |
| **F03** | Dịch hai chiều Nhật ↔ Việt | Hỗ trợ **OpenAI GPT-4o-mini** và tự động dự phòng sang **MyMemory Translation API** miễn phí |
| **F04** | Phụ đề song ngữ thời gian thực | Đồng bộ qua **WebSocket** giữa các thiết bị trong cùng phòng; hiển thị 2 cấp (bản tạm thời → thay bằng bản đã chốt), cuộn lịch sử và đo độ trễ |
| **F05** | Đọc bản dịch bằng giọng nói (TTS) | Bật/tắt đọc bản dịch tự động cho cả Tiếng Việt (`vi-VN`) và Tiếng Nhật (`ja-JP`) |
| **F06** | Phòng họp hai phía qua link | Tạo phòng bằng mã 8 ký tự, sao chép **link mời** trực tiếp; hỗ trợ **WebRTC P2P** miễn phí và **Daily Video SDK** |
| **F07** | Lưu và xuất bản ghi hội thoại | Tự động lưu các câu song ngữ đã chốt (MongoDB ở bản Spring Boot / Durable Object SQLite ở bản Cloudflare) và xuất file **`.txt`** |
| **F08** | Chatbot giải thích song ngữ | Trợ lý giải thích từ vựng, ngữ pháp, cách nói lịch sự (Keigo) theo ngữ cảnh 8 câu gần nhất; trả lời song ngữ Việt–Nhật, giới hạn **20 lượt/phòng** và có **bộ lọc nội dung** |
| **F09** | Dịch tài liệu đối tác | Dịch `.docx`, `.xlsx`, `.pdf`, `.txt` giữ bố cục/bảng biểu (Apache POI & PDFBox), hỗ trợ **Glossary thuật ngữ riêng** và tự động xóa file tạm sau **15 phút** |

---

## Hai phiên bản trong cùng kho mã nguồn

1. **Bản Java Spring Boot (thư mục gốc):**
   - Spring Boot `3.3.5` (Java 17, Gradle Wrapper `8.14.3`), Thymeleaf, Spring WebSocket (STOMP), Spring Data MongoDB, Apache POI, Apache PDFBox, Docker Compose.
   - Đầy đủ toàn bộ F01–F09 (bao gồm dịch file Word `.docx`, Excel `.xlsx`, PDF).
2. **Bản Cloudflare Workers (`cloudflare-worker/`):**
   - Chạy online miễn phí 24/7 trên `*.workers.dev` (không cold start, có sẵn HTTPS), lưu trữ bền vững bằng **Cloudflare Durable Object SQLite (`RoomHub`)**.
   - Hỗ trợ WebSocket realtime, WebRTC P2P, Daily Video, TTS, xuất `.txt`, Trợ lý song ngữ và dịch tài liệu `.txt`/`.csv`/`.md` kèm Glossary.

---

## Cấu trúc dự án

```text
jpvn-web/
├── build.gradle                              # Cấu hình Gradle (Spring Boot, WebSocket, MongoDB, POI, PDFBox)
├── Dockerfile & docker-compose.yml           # Đóng gói và chạy Spring Boot + MongoDB 7 (Volume bền vững)
├── application-local.properties.example      # Mẫu cấu hình API key cục bộ (không push lên Git)
├── .env.example                              # Mẫu biến môi trường cho Docker Compose
├── src/main/java/vn/jpvn/translate/
│   ├── JpVnTranslateApplication.java         # Điểm vào ứng dụng (bật @EnableScheduling)
│   ├── config/                               # Cấu hình WebSocket STOMP & thuộc tính jpvn.*
│   ├── room/                                 # Quản lý phòng họp (Room, RoomService, RoomRepository)
│   ├── speech/                               # Nhận dạng giọng nói Whisper (F02) & nhận diện ngôn ngữ
│   ├── translation/                          # Dịch hai chiều JA ↔ VI (F03)
│   ├── subtitle/                             # Luồng xử lý phụ đề song ngữ thời gian thực (F04)
│   ├── metrics/                              # Đo độ trễ bản tạm / bản ổn định (T08)
│   ├── video/                                # Tích hợp Daily Video SDK (F06)
│   ├── transcript/                           # Lưu MongoDB & xuất bản ghi .txt (F07)
│   ├── chat/                                 # Chatbot giải thích song ngữ có bộ lọc & giới hạn lượt (F08)
│   ├── document/                             # Dịch tài liệu DOCX/XLSX/PDF + Glossary + tự xóa (F09)
│   └── web/                                  # Controllers (Web UI, REST API, WebRTC Signaling)
├── src/main/resources/
│   ├── templates/                            # Giao diện Thymeleaf: join, room, documents, ended, reconnect
│   └── static/                               # CSS dark studio & JS (device-check.js, subtitles.js)
├── src/test/java/vn/jpvn/translate/          # Unit test (Room, LanguageDetector, Latency, F07–F09)
└── cloudflare-worker/                        # Phiên bản deploy miễn phí lên Cloudflare Workers (*.workers.dev)
```

---

## Các đường dẫn & API chính

| Phương thức & Đường dẫn | Chức năng |
| --- | --- |
| `GET /join` | Trang chủ: tạo phòng, vào bằng mã, kiểm tra Micro & Camera |
| `GET /rooms/{code}` | Phòng họp song ngữ (Video P2P / Daily, phụ đề 2 cấp, TTS, Trợ lý song ngữ) |
| `GET /documents` | Trang dịch tài liệu đối tác kèm Glossary (F09) |
| `WS /ws` | Kênh WebSocket STOMP đồng bộ phụ đề & tín hiệu WebRTC |
| `POST /api/rooms/{code}/audio` | Nhận đoạn audio 3,5 giây từ micro trình duyệt (F01/F02) |
| `POST /api/rooms/{code}/utterance` | Dịch câu nói 2 chiều và phát song ngữ cho cả phòng (F03/F04) |
| `GET /api/rooms/{code}/metrics` | Thống kê độ trễ bản tạm `< 2s`, bản ổn định `< 4s` (T08) |
| `GET /api/rooms/{code}/daily` | Tạo phòng & meeting token Daily Video (F06) |
| `GET /api/rooms/{code}/transcript.txt` | Tải bản ghi hội thoại song ngữ `.txt` (F07) |
| `POST /api/rooms/{code}/chat` | Hỏi đáp & giải thích song ngữ theo ngữ cảnh (F08) |
| `POST /api/documents/translate` | Dịch tài liệu đối tác `.docx`/`.xlsx`/`.pdf`/`.txt` (F09) |

---

## Hướng dẫn chạy

### 1. Chạy trực tiếp bằng Gradle (JDK 17+)

*(Tùy chọn)* Sao chép `application-local.properties.example` thành `application-local.properties` để điền `jpvn.openai.api-key`, `jpvn.daily.api-key` hoặc `spring.data.mongodb.uri` (file này đã nằm trong `.gitignore`).

```powershell
.\gradlew.bat bootRun --args="--server.port=8081"
```

Mở trình duyệt tại **http://localhost:8081**.

Chạy toàn bộ kiểm thử tự động:

```powershell
.\gradlew.bat test
```

### 2. Chạy trọn bộ Spring Boot + MongoDB bằng Docker Compose

1. Sao chép `.env.example` thành `.env` (điền `DAILY_API_KEY` / `OPENAI_API_KEY` nếu có).
2. Khởi chạy (dữ liệu MongoDB lưu bền vững trong volume `mongodata`):

```powershell
docker compose up --build -d
```

Mở **http://localhost:8081**. Dừng hệ thống bằng `docker compose down`.

### 3. Deploy miễn phí lên Cloudflare Workers (`*.workers.dev`)

1. Trên **Cloudflare Dashboard** → **Compute → Workers & Pages → Create → Import a repository** → chọn repo GitHub.
2. Cấu hình:
   - **Root directory:** `cloudflare-worker`
   - **Build command:** *(để trống)*
   - **Deploy command:** `npx wrangler deploy`
3. Trong **Settings → Variables and secrets** *(Runtime)*, thêm Secret `DAILY_API_KEY` (và `OPENAI_API_KEY` nếu muốn bật Whisper + GPT-4o-mini).
