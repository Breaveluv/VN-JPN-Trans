# JP-VN Translate (Spring Boot + Thymeleaf)

Giao diện bản 1: vào phòng, phòng họp có phụ đề song ngữ, kết thúc phòng, và kết nối lại.
Phụ đề hiện đang là mô phỏng bằng JavaScript. Phần nhận dạng và dịch thật sẽ nối vào sau.

## Chạy thử

Yêu cầu: JDK 17 trở lên (đã tích hợp sẵn Gradle Wrapper).

    .\gradlew.bat bootRun

(Trên macOS/Linux: `./gradlew bootRun`)

Mở http://localhost:8080 rồi bấm "Tạo phòng mới".

Chạy test:

    .\gradlew.bat test

## Chạy bằng Docker Compose

Sao chép `.env.example` thành `.env` (điền `DAILY_API_KEY` / `OPENAI_API_KEY` nếu có), rồi chạy:

    docker compose up --build -d

Mở http://localhost:8081. Dừng container:

    docker compose down

## Cấu trúc

    src/main/java/vn/jpvn/translate/
      JpVnTranslateApplication.java   điểm vào
      room/Room.java                  bản ghi phòng
      room/RoomService.java           tạo, tìm, kết thúc phòng (bộ nhớ)
      web/RoomController.java         các route và màn hình
    src/main/resources/
      templates/                      Thymeleaf: join, room, ended, reconnect, room-not-found
      templates/fragments/layout.html head và thanh điều hướng dùng chung
      static/css/app.css              giao diện
      static/js/subtitles.js          phụ đề mô phỏng

## Các route

| Đường dẫn | Màn hình |
| --- | --- |
| GET /join | 1. Vào phòng |
| POST /rooms | Tạo phòng, chuyển tới /rooms/{code} |
| POST /rooms/join | Vào phòng bằng mã |
| GET /rooms/{code} | 2. Phòng họp |
| POST /rooms/{code}/leave | Rời phòng, chuyển tới màn hình kết thúc |
| GET /rooms/{code}/ended | 3. Kết thúc phòng |
| GET /rooms/{code}/reconnect?attempt=2 | 4. Lỗi và kết nối lại |

## Bước tiếp theo

1. Thay phụ đề mô phỏng bằng WebSocket (Spring WebSocket với STOMP). Trình duyệt gửi đoạn âm thanh, server gọi API nhận dạng và dịch, rồi đẩy phụ đề về đúng phòng.
2. Tích hợp Daily để truyền video và âm thanh giữa hai trình duyệt. Backend cấp mã truy cập cho từng người tham gia.
3. Chuyển RoomService sang lưu trữ bền vững nếu cần (Spring Data JPA).
4. Thêm Spring Security khi cần đăng nhập (bản 1 dùng mã phòng).

## Lưu ý

- Phiên bản Spring Boot trong build.gradle là 3.3.5. Trước khi nộp, nên kiểm tra phiên bản mới nhất trên start.spring.io.
- Dự án đã chuyển sang Gradle kèm Gradle Wrapper (`gradlew` / `gradlew.bat`), không cần cài sẵn Gradle toàn cục.
