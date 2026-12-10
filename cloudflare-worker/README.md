# JP-VN Translate (Cloudflare Workers · `*.workers.dev`)

Phiên bản chạy 100% miễn phí 24/7 trên **Cloudflare Workers** (không cold start, có sẵn HTTPS, WebSocket realtime bằng Durable Object `RoomHub`, Daily Video SDK, kiểm tra Mic/Cam và dịch Nhật ↔ Việt).

## Deploy miễn phí từ GitHub lên `*.workers.dev`

1. Push repo lên **GitHub**.
2. Vào **Cloudflare Dashboard** → **Compute (Workers)** → **Create** → **Import a repository** (chọn repo GitHub của bạn).
3. Trong phần cấu hình Build:
   - **Root directory:** `cloudflare-worker` *(nếu bạn push cả thư mục `jpvn-web` lên GitHub)* — hoặc để trống nếu push riêng thư mục `cloudflare-worker`.
   - **Build command:** để trống
   - **Deploy command:** `npx wrangler deploy`
4. Bấm **Save and Deploy** → sau ~30 giây sẽ nhận được link miễn phí:
   `https://jp-vn-translate.<subdomain-cua-ban>.workers.dev`

## Thêm API Key (Secrets) trên Cloudflare

Vào Worker vừa tạo → **Settings** → **Variables and Secrets** → **Add**:
- `DAILY_API_KEY`: API key lấy từ Daily Dashboard (*Developers*) để bật gọi video 2 người.
- `OPENAI_API_KEY` *(tùy chọn)*: nếu có sẽ dùng Whisper + GPT-4o-mini; nếu bỏ trống hệ thống tự dùng Web Speech API + MyMemory miễn phí.

## Chạy thử trên máy cá nhân (tùy chọn)

```powershell
cd cloudflare-worker
npx wrangler dev
```
