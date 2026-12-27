# JP-VN Translate · Verification & Evaluation Harness

Hệ thống **Harness** thống nhất kiểm soát chất lượng mã nguồn, bảo mật, hợp đồng API và độ chính xác dịch thuật 5 ngôn ngữ × 3 mức kính ngữ cho toàn bộ dự án `jpvn-web`.

## Cấu trúc

- `harness/run-harness.mjs` — Điểm vào duy nhất chạy toàn bộ các cổng kiểm tra và sinh báo cáo `harness/reports/latest.json`.
- `harness/gates/static-guardrails.mjs` — Cổng kiểm tra tĩnh (cú pháp JS & HTML inline script, quét secret, SQL tham số hóa D1, chuẩn 5 ngôn ngữ / 3 kính ngữ, cache-busting, timeout, security headers).
- `harness/evals/cases.jsonl` — Bộ dữ liệu đánh giá (JSONL) gồm 30 ca kiểm thử: nhận diện 5 ngôn ngữ, bảo toàn Glossary, làm sạch đầu ra AI, lọc prompt injection, `.srt`/`.vtt`, vòng đời `alarm()`, hợp đồng định tuyến/thanh toán và D1 parity.
- `harness/evals/runner.mjs` — Trình chạy Eval không tốn phí API (hỗ trợ `--experiment`, `--save`, `--compare`, `--tag`, `--strict`).
- `harness/openworker-eval-setup.mjs` — Cầu nối tùy chọn sang `@openworkerai/harness-sdk` (chạy trên Node.js local/Railway khi cần LLM Judge; không chạy trực tiếp trong Cloudflare Workers V8 isolate).

## Cách sử dụng

```bash
# Chạy nhanh (Static Guardrails + 30 Eval Cases + Worker Unit Tests)
node harness/run-harness.mjs

# Chạy toàn diện (kèm Spring Boot Gradle Test + Playwright E2E)
node harness/run-harness.mjs --full

# Kiểm tra thêm endpoint Production thực tế
node harness/run-harness.mjs --live https://vn-jpn-trans.nam-bule12.workers.dev

# Chế độ nghiêm ngặt (fail cả các hạng mục cần cải thiện)
node harness/run-harness.mjs --strict

# Lưu & so sánh 2 lần chạy Eval (trước / sau khi sửa prompt hoặc logic)
node harness/evals/runner.mjs --experiment baseline --save
node harness/evals/runner.mjs --experiment after-fix --save
node harness/evals/runner.mjs --compare harness/reports/baseline.json harness/reports/after-fix.json
```
