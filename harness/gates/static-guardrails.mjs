// JP-VN Translate · Static Architectural & Security Guardrails Gate
// Kiểm tra bất biến kiến trúc, bảo mật, đa ngôn ngữ, 3 kính ngữ và cache-busting trên toàn repo
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '../..');

function walkFiles(dir, extList, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.wrangler', '.git', 'build', '.gradle', 'graphify-out', 'test-results', 'playwright-report'].includes(entry.name)) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, extList, out);
    else if (extList.some((ext) => entry.name.endsWith(ext))) out.push(full);
  }
  return out;
}

function rel(p) {
  return path.relative(ROOT, p).replace(/\\/g, '/');
}

export function runStaticGuardrails() {
  const findings = [];
  const checks = [];

  const record = (id, title, passed, severity, detail, file = '', fix = '') => {
    checks.push({ id, title, passed, severity, detail, file });
    if (!passed) findings.push({ id, title, severity, detail, file, fix });
  };

  // 1. Kiểm tra cú pháp toàn bộ file JS/MJS (Worker + Frontend + Harness + Spring static)
  const jsFiles = [
    ...walkFiles(path.join(ROOT, 'cloudflare-worker', 'src'), ['.js', '.mjs']),
    ...walkFiles(path.join(ROOT, 'cloudflare-worker', 'public'), ['.js']),
    ...walkFiles(path.join(ROOT, 'src', 'main', 'resources', 'static', 'js'), ['.js']),
    ...walkFiles(path.join(ROOT, 'harness'), ['.js', '.mjs']),
  ];
  const syntaxErrors = [];
  for (const f of jsFiles) {
    try {
      execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' });
    } catch (e) {
      syntaxErrors.push(`${rel(f)}: ${String(e.stderr || e.message).trim().split('\n')[0]}`);
    }
  }
  record(
    'guard-js-syntax',
    `Cú pháp JS/MJS (${jsFiles.length} file)`,
    syntaxErrors.length === 0,
    'blocking',
    syntaxErrors.length ? syntaxErrors.join('; ') : `${jsFiles.length}/${jsFiles.length} file hợp lệ`,
    syntaxErrors[0] || '',
    'Sửa lỗi cú pháp JS được báo trước khi chạy ứng dụng.',
  );

  // 2. Kiểm tra cú pháp toàn bộ <script> inline trong 17 file HTML
  const htmlFiles = [
    ...walkFiles(path.join(ROOT, 'cloudflare-worker', 'public'), ['.html']),
    ...walkFiles(path.join(ROOT, 'src', 'main', 'resources', 'templates'), ['.html']),
  ];
  const inlineErrors = [];
  let inlineScriptCount = 0;
  for (const f of htmlFiles) {
    const html = fs.readFileSync(f, 'utf8');
    const re = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;
    let m;
    let idx = 0;
    while ((m = re.exec(html)) !== null) {
      inlineScriptCount++;
      try {
        new vm.Script(m[1], { filename: `${rel(f)}#script${++idx}` });
      } catch (err) {
        inlineErrors.push(`${rel(f)}#script${idx}: ${err.message}`);
      }
    }
  }
  record(
    'guard-html-inline-js',
    `Cú pháp <script> inline (${htmlFiles.length} trang HTML, ${inlineScriptCount} khối)`,
    inlineErrors.length === 0,
    'blocking',
    inlineErrors.length ? inlineErrors.join('; ') : `0 lỗi trên ${htmlFiles.length} trang`,
    inlineErrors[0] || '',
    'Kiểm tra lại khối <script> báo lỗi trong file HTML tương ứng.',
  );

  // 3. Quét bí mật rò rỉ (API keys, token thật, hardcoded ADMIN_KEY)
  const scanFiles = [
    ...walkFiles(path.join(ROOT, 'cloudflare-worker', 'src'), ['.js']),
    ...walkFiles(path.join(ROOT, 'cloudflare-worker', 'public'), ['.html', '.js']),
    ...walkFiles(path.join(ROOT, 'src', 'main'), ['.java', '.properties', '.html', '.js']),
  ];
  const secretPatterns = [
    { name: 'OpenAI Key', re: /\bsk-[A-Za-z0-9_-]{24,}\b/ },
    { name: 'Google API Key', re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
    { name: 'GitHub PAT', re: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/ },
    { name: 'Private Key Block', re: /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  ];
  const secretHits = [];
  for (const f of scanFiles) {
    const content = fs.readFileSync(f, 'utf8');
    for (const pat of secretPatterns) {
      if (pat.re.test(content)) secretHits.push(`${pat.name} trong ${rel(f)}`);
    }
  }
  record(
    'guard-secret-scan',
    `Quét rò rỉ khóa bí mật (${scanFiles.length} file mã nguồn)`,
    secretHits.length === 0,
    'blocking',
    secretHits.length ? secretHits.join('; ') : 'Không phát hiện API key/private key hardcode',
    secretHits[0] || '',
    'Xóa khóa khỏi mã nguồn, xoay khóa ngay và đưa vào Cloudflare Secrets / biến môi trường.',
  );

  // 4. Kiểm tra chuẩn 5 ngôn ngữ & 3 mức kính ngữ trong Worker + Spring Boot
  const utilsSrc = fs.readFileSync(path.join(ROOT, 'cloudflare-worker', 'src', 'utils.js'), 'utf8');
  const aiSrc = fs.readFileSync(path.join(ROOT, 'cloudflare-worker', 'src', 'ai.js'), 'utf8');
  const has5Langs = ['vi:', 'ja:', 'en:', 'ko:', 'zh:'].every((k) => utilsSrc.includes(k));
  const has3Tones = ['casual', 'polite', 'keigo'].every((t) => aiSrc.includes(`'${t}'`));
  record(
    'guard-5lang-3tone',
    'Chuẩn sản phẩm 5 ngôn ngữ (vi/ja/en/ko/zh) & 3 kính ngữ',
    has5Langs && has3Tones,
    'blocking',
    has5Langs && has3Tones ? 'Đầy đủ 5 ngôn ngữ & 3 mức kính ngữ' : 'Thiếu khai báo ngôn ngữ hoặc mức kính ngữ',
    'cloudflare-worker/src/utils.js',
    'Đảm bảo đủ 5 mã ngôn ngữ và 3 mức casual/polite/keigo.',
  );

  // 5. Kiểm tra SQL injection trong D1 Store (mọi câu prepare phải không ghép biến ${...})
  const d1Path = path.join(ROOT, 'cloudflare-worker', 'src', 'd1-store.js');
  const d1Src = fs.existsSync(d1Path) ? fs.readFileSync(d1Path, 'utf8') : '';
  const unsafeSql = /db\.prepare\s*\(\s*`[^`]*\$\{/.test(d1Src);
  record(
    'guard-d1-parameterized-sql',
    'D1 SQL tham số hóa 100% (chống SQL Injection)',
    !unsafeSql,
    'blocking',
    unsafeSql ? 'Phát hiện ghép chuỗi nội suy trong db.prepare()' : 'Toàn bộ truy vấn D1 dùng ? + .bind()',
    'cloudflare-worker/src/d1-store.js',
    'Thay toàn bộ biến ghép chuỗi trong SQL bằng placeholder ? và .bind(...).',
  );

  // 6. Kiểm tra đồng nhất phiên bản cache-busting (?v=N) cho các script dùng chung
  const scriptVersionMap = new Map();
  for (const f of walkFiles(path.join(ROOT, 'cloudflare-worker', 'public'), ['.html'])) {
    const html = fs.readFileSync(f, 'utf8');
    const re = /src="(\/js\/[^"?]+)\?v=(\d+)"/g;
    let m;
    while ((m = re.exec(html)) !== null) {
      const scriptName = m[1];
      const ver = m[2];
      if (!scriptVersionMap.has(scriptName)) scriptVersionMap.set(scriptName, new Map());
      const vMap = scriptVersionMap.get(scriptName);
      if (!vMap.has(ver)) vMap.set(ver, []);
      vMap.get(ver).push(rel(f));
    }
  }
  const versionDrifts = [];
  for (const [scriptName, vMap] of scriptVersionMap.entries()) {
    if (vMap.size > 1) {
      const parts = Array.from(vMap.entries()).map(([v, files]) => `v=${v} (${files.join(', ')})`);
      versionDrifts.push(`${scriptName}: ${parts.join(' vs ')}`);
    }
  }
  record(
    'guard-asset-cache-version',
    'Đồng nhất phiên bản cache-busting (?v=) trên các trang HTML',
    versionDrifts.length === 0,
    'should_fix',
    versionDrifts.length ? versionDrifts.join(' | ') : 'Tất cả script dùng chung đều khớp cùng phiên bản ?v=',
    'cloudflare-worker/public/dashboard.html',
    'Cập nhật các trang dùng ?v= cũ lên phiên bản mới nhất để tránh trình duyệt tải nhầm file cache cũ.',
  );

  // 7. Kiểm tra forward header x-room-token ở tuyến /verify trong Worker Router (room-routes.js / index.js)
  const indexSrc = fs.readFileSync(path.join(ROOT, 'cloudflare-worker', 'src', 'index.js'), 'utf8');
  const roomRoutesPath = path.join(ROOT, 'cloudflare-worker', 'src', 'room-routes.js');
  const roomRoutesSrc = fs.existsSync(roomRoutesPath) ? fs.readFileSync(roomRoutesPath, 'utf8') : '';
  const verifyBlockMatch = (roomRoutesSrc + '\n' + indexSrc).match(/if\s*\(action === 'verify'[\s\S]{0,300}\}/);
  const verifyForwardsToken = verifyBlockMatch ? /x-room-token|headers/.test(verifyBlockMatch[0]) : false;
  record(
    'guard-verify-forwards-token',
    'Chuyển tiếp header x-room-token trên tuyến POST /api/rooms/{code}/verify',
    verifyForwardsToken,
    'must_fix',
    verifyForwardsToken
      ? 'Header x-room-token được chuyển tiếp tới RoomHub /verify'
      : 'room-routes.js/index.js gọi stub.fetch("https://room/verify") mà không chuyển header x-room-token -> isHostRejoin bị bỏ qua nếu client chỉ gửi token qua header',
    'cloudflare-worker/src/room-routes.js',
    'Chuyển tiếp headers: token ? { "x-room-token": token } : {} trong nhánh action === "verify".',
  );

  // 8. Kiểm tra giới hạn timeout cho mọi fetch() ra ngoài trong Worker src/
  const workerSrcFiles = walkFiles(path.join(ROOT, 'cloudflare-worker', 'src'), ['.js']);
  const missingTimeout = [];
  for (const f of workerSrcFiles) {
    const src = fs.readFileSync(f, 'utf8');
    const re = /fetch\(\s*['"`]https:\/\/(?!room\/)[^'"`]+['"`]\s*(?:,\s*\{([\s\S]{0,450}?)\})?\s*\)/g;
    let m;
    while ((m = re.exec(src)) !== null) {
      if (!m[1] || !m[1].includes('AbortSignal.timeout')) {
        missingTimeout.push(rel(f));
      }
    }
  }
  record(
    'guard-external-fetch-timeout',
    'Mọi fetch() ra API bên ngoài đều có AbortSignal.timeout',
    missingTimeout.length === 0,
    'should_fix',
    missingTimeout.length ? `Thiếu timeout tại: ${Array.from(new Set(missingTimeout)).join(', ')}` : '100% external fetch() đều có timeout',
    missingTimeout[0] || '',
    'Thêm signal: AbortSignal.timeout(12000) để tránh treo Worker khi API ngoài chậm.',
  );

  // 9. Kiểm tra cơ chế dịch song song có giới hạn trong /api/translate/text (hiệu năng dịch tài liệu dài)
  const seqDocLoop = /for\s*\(const block of paragraphs\)\s*\{[\s\S]{0,260}?await translateSegmentWithGlossary/.test(indexSrc);
  record(
    'guard-doc-translate-concurrency',
    'Hiệu năng dịch nhiều đoạn trong /api/translate/text (song song có giới hạn)',
    !seqDocLoop,
    'should_fix',
    seqDocLoop
      ? '/api/translate/text đang dịch tuần tự từng đoạn (for...await tối đa 30 đoạn) -> tài liệu dài mất 20–40 giây'
      : 'Đã xử lý dịch song song theo lô giới hạn concurrency',
    'cloudflare-worker/src/index.js',
    'Dùng pool concurrency 4–5 đoạn song song để rút ngắn 3–4 lần thời gian dịch tài liệu/PDF/Office.',
  );

  // 10. Kiểm tra D1 session cleanup (dọn phiên hết hạn tránh phình bảng sessions)
  const hasSessionCleanup = /DELETE FROM sessions WHERE expires_at\s*</i.test(d1Src);
  record(
    'guard-d1-session-gc',
    'Dọn phiên đăng nhập hết hạn trong bảng D1 sessions',
    hasSessionCleanup,
    'should_fix',
    hasSessionCleanup
      ? 'Đã có cơ chế dọn hàng loạt phiên hết hạn trong D1'
      : 'd1-store.js chỉ xóa 1 phiên nếu người dùng gửi lại đúng token cũ; phiên hết hạn bỏ quên sẽ tích tụ lâu dài trong D1',
    'cloudflare-worker/src/d1-store.js',
    'Bổ sung dọn phiên hết hạn theo xác suất hoặc qua Cron Trigger / khi login.',
  );

  // 11. Kiểm tra Security Headers trên response Worker (X-Content-Type-Options, Referrer-Policy, X-Frame-Options)
  const hasSecHeaders = /x-content-type-options/i.test(indexSrc) || /x-content-type-options/i.test(utilsSrc);
  record(
    'guard-http-security-headers',
    'HTTP Security Headers trên Cloudflare Worker (nosniff, Referrer-Policy, Frame-Options)',
    hasSecHeaders,
    'should_fix',
    hasSecHeaders
      ? 'Đã gắn Security Headers chuẩn trên response'
      : 'Chưa gắn X-Content-Type-Options, Referrer-Policy, X-Frame-Options trên response từ Worker & ASSETS',
    'cloudflare-worker/src/index.js',
    'Bọc hàm gắn security headers mặc định ở điểm trả Response cuối cùng của Worker.',
  );

  // 12. Kiểm tra kích thước module phòng họp trên cả Worker (room.js) & Spring Boot (subtitles.js)
  const roomJsLines = fs.readFileSync(path.join(ROOT, 'cloudflare-worker', 'public', 'js', 'room.js'), 'utf8').split('\n').length;
  const springSubLines = fs.readFileSync(path.join(ROOT, 'src', 'main', 'resources', 'static', 'js', 'subtitles.js'), 'utf8').split('\n').length;
  record(
    'guard-room-js-modularity',
    `Độ gọn nhẹ module phòng họp (room.js=${roomJsLines}, subtitles.js=${springSubLines} dòng)`,
    roomJsLines <= 900 && springSubLines <= 900,
    'advisory',
    (roomJsLines > 900 || springSubLines > 900)
      ? `File vượt 900 dòng: room.js=${roomJsLines}, subtitles.js=${springSubLines}`
      : `Cả 2 đều gọn nhẹ (room.js=${roomJsLines}, subtitles.js=${springSubLines} dòng)`,
    roomJsLines > 900 ? 'cloudflare-worker/public/js/room.js' : 'src/main/resources/static/js/subtitles.js',
    'Tách thành các controller nhỏ theo chức năng (ASR, RTC, Chat, Captions).',
  );

  // 13. Chạy Biome Linter (nếu đã cài @biomejs/biome trong cloudflare-worker)
  const biomeScript = path.join(ROOT, 'cloudflare-worker', 'node_modules', '@biomejs', 'biome', 'bin', 'biome');
  if (fs.existsSync(biomeScript)) {
    let lintPassed = true;
    let lintDetail = '0 lỗi / cảnh báo Biome';
    try {
      const out = execFileSync(process.execPath, [biomeScript, 'lint', '--error-on-warnings', '--config-path=.', '.'], {
        cwd: ROOT,
        stdio: 'pipe',
        encoding: 'utf8',
      });
      const summary = String(out || '').trim().split('\n').pop();
      if (summary) lintDetail = `0 lỗi/cảnh báo (${summary})`;
    } catch (err) {
      lintPassed = false;
      const out = String(err.stdout || '') + '\n' + String(err.stderr || '');
      lintDetail = out.trim().split('\n').slice(-4).join(' | ');
    }
    record(
      'guard-biome-lint',
      'Biome Linter (Worker, Frontend, Harness, Spring JS)',
      lintPassed,
      'should_fix',
      lintDetail,
      'biome.json',
      'Chạy `npm run lint` trong cloudflare-worker/ và sửa toàn bộ lỗi/cảnh báo Biome.',
    );
  }

  return { checks, findings };
}
