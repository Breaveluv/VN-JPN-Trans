import { test, expect } from '@playwright/test';

function attachPageErrorCollector(page) {
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  return errors;
}

test.describe('JP-VN Translate · E2E trình duyệt thật', () => {
  test('Trang chủ, giao diện Sáng/Tối, PWA assets và đăng ký/đăng nhập/nâng cấp gói', async ({ page, request }) => {
    const errors = attachPageErrorCollector(page);

    // Kiểm tra PWA manifest, service worker và icons
    const manifestRes = await request.get('/manifest.json');
    expect(manifestRes.ok()).toBeTruthy();
    const manifest = await manifestRes.json();
    expect(manifest.icons.length).toBeGreaterThanOrEqual(2);
    expect((await request.get('/sw.js')).ok()).toBeTruthy();
    expect((await request.get('/icons/icon-192.png')).ok()).toBeTruthy();
    expect((await request.get('/icons/icon-512.png')).ok()).toBeTruthy();

    await page.goto('/');
    await expect(page.locator('#createRoomForm')).toBeVisible();

    // Đổi giao diện Sáng (mặc định Studio Paper) <-> Tối (Studio Slate)
    const themeBtn = page.locator('#themeToggleBtn');
    await expect(themeBtn).toBeVisible();
    await expect(page.locator('body')).not.toHaveClass(/theme-dark/);
    await themeBtn.click();
    await expect(page.locator('body')).toHaveClass(/theme-dark/);
    await themeBtn.click();
    await expect(page.locator('body')).not.toHaveClass(/theme-dark/);

    // Thử chuyển đổi 3 sắc thái kính ngữ mẫu trên trang chủ
    await page.click('#tonePreviewTabs button[data-tone="casual"]');
    await expect(page.locator('#toneSampleOutput')).toContainText('決めようね');
    await page.click('#tonePreviewTabs button[data-tone="keigo"]');
    await expect(page.locator('#toneSampleOutput')).toContainText('ご確認いただけますでしょうか');

    // Đăng ký tài khoản mới
    const email = `e2e_${Date.now()}@example.com`;
    await page.click('#authHeaderBtn');
    await expect(page.locator('#authModal')).toBeVisible();
    await page.click('#authTabRegister');
    await page.fill('#authNameInput', 'Tester E2E');
    await page.fill('#authEmailInput', email);
    await page.fill('#authPasswordInput', 'secret123');
    await page.click('#authSubmitBtn');
    await expect(page.locator('#authModal')).toBeHidden();
    await expect(page.locator('#authHeaderBtn')).toContainText('Tester E2E');

    // Mở modal nâng cấp gói và nâng cấp (demo mode trên local dev)
    await page.click('#headerPlanBtn');
    await expect(page.locator('#planModal')).toBeVisible();
    await page.click('#planModal .choose-plan-btn[data-plan="pro"]');
    await expect(page.locator('#vietqrBox')).toBeVisible();
    await page.click('#vietqrConfirmDemoBtn');
    await expect(page.locator('#headerPlanBtn')).toContainText('Pro');

    expect(errors).toEqual([]);
  });

  test('Phòng họp 2 tab (Chủ phòng + Khách): mật khẩu, WebSocket phụ đề, khóa phòng, .srt/.vtt và khách rời không đóng phòng', async ({ browser }) => {
    const hostCtx = await browser.newContext();
    const guestCtx = await browser.newContext();
    const hostPage = await hostCtx.newPage();
    const guestPage = await guestCtx.newPage();
    const hostErrors = attachPageErrorCollector(hostPage);
    const guestErrors = attachPageErrorCollector(guestPage);

    // 1. Chủ phòng tạo phòng có mật khẩu
    await hostPage.goto('/');
    await hostPage.fill('#createNameInput', 'Chủ Phòng Nam');
    await hostPage.check('#usePasswordToggle');
    await hostPage.fill('#createPasswordInput', 'pass999');
    await hostPage.click('#createRoomForm button[type="submit"]');

    await hostPage.waitForURL(/\/room(\.html)?\?code=/);
    const roomUrl = new URL(hostPage.url());
    const roomCode = roomUrl.searchParams.get('code');
    expect(roomCode).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    await expect(hostPage.locator('#selfHostBadge')).toBeVisible();
    await expect(hostPage.locator('#wsStatus')).toContainText('Đã kết nối');

    // 2. Khách mở link mời -> nhập sai mật khẩu bị chặn -> nhập đúng mật khẩu vào phòng
    await guestPage.goto(`/room.html?code=${encodeURIComponent(roomCode)}`);
    await expect(guestPage.locator('#nameGateModal')).toBeVisible();
    await expect(guestPage.locator('#passwordGateField')).toBeVisible();
    await guestPage.fill('#nameGateInput', 'Khách Tanaka');
    await guestPage.fill('#passwordGateInput', 'wrong');
    await guestPage.click('#nameGateForm button[type="submit"]');
    await expect(guestPage.locator('#gateError')).toBeVisible();

    await guestPage.fill('#passwordGateInput', 'pass999');
    await guestPage.click('#nameGateForm button[type="submit"]');
    await expect(guestPage.locator('#nameGateModal')).toBeHidden();
    await expect(guestPage.locator('#wsStatus')).toContainText('Đã kết nối');

    // Cả hai bên thấy hiện diện 2/2
    await expect(hostPage.locator('#participantBadge')).toContainText('2/2');
    await expect(guestPage.locator('#participantBadge')).toContainText('2/2');

    // 3. Chủ phòng gửi câu nhanh -> cả Chủ phòng & Khách nhận phụ đề song ngữ realtime
    await hostPage.fill('#quickTextInput', 'Xin chào');
    await hostPage.click('#quickSendBtn');
    await expect(hostPage.locator('#captionsList .cap-row').first()).toContainText('Xin chào');
    await expect(guestPage.locator('#captionsList .cap-row').first()).toContainText('Xin chào');

    // 4. Mở menu Thêm -> kiểm tra nút Khóa phòng, Giọng AI TTS, và tải .srt/.vtt có gắn token
    await hostPage.click('#moreDockBtn');
    await expect(hostPage.locator('#moreDockMenu')).toBeVisible();
    const srtHref = await hostPage.locator('#exportSrtLink').getAttribute('href');
    const vttHref = await hostPage.locator('#exportVttLink').getAttribute('href');
    expect(srtHref).toContain('transcript.srt?token=');
    expect(vttHref).toContain('transcript.vtt?token=');

    const srtRes = await hostCtx.request.get(srtHref);
    expect(srtRes.ok()).toBeTruthy();
    expect(await srtRes.text()).toContain('Xin chào');

    const vttRes = await hostCtx.request.get(vttHref);
    expect(vttRes.ok()).toBeTruthy();
    expect(await vttRes.text()).toContain('WEBVTT');

    await hostPage.click('#hostLockBtn');
    await expect(hostPage.locator('#mediaAlert')).toContainText('Đã khóa phòng');

    // 5. Khách rời phòng -> phòng của Chủ phòng KHÔNG bị đóng!
    await guestPage.click('#leaveRoomBtn');
    await guestPage.waitForURL(/\/ended(\.html)?/);
    await expect(guestPage.locator('#downloadSrtLink')).toHaveAttribute('href', /transcript\.srt\?token=/);
    await expect(guestPage.locator('#downloadVttLink')).toHaveAttribute('href', /transcript\.vtt\?token=/);

    const statusAfterGuestLeft = await hostCtx.request.get(`/api/rooms/${encodeURIComponent(roomCode)}/status`);
    const stJson = await statusAfterGuestLeft.json();
    expect(stJson.exists).toBe(true);

    // 6. Chủ phòng xác nhận đóng phòng cho tất cả -> chuyển sang ended.html
    await hostPage.click('#leaveRoomBtn');
    await expect(hostPage.locator('#hostLeaveModal')).toBeVisible();
    await hostPage.click('#hostCloseRoomBtn');
    await hostPage.waitForURL(/\/ended(\.html)?/);

    expect(hostErrors).toEqual([]);
    expect(guestErrors).toEqual([]);
    await hostCtx.close();
    await guestCtx.close();
  });

  test('Các trang phụ (Thông dịch 1 máy, Nói AI, Dịch tài liệu Office, Dashboard, Admin) không lỗi JS', async ({ page }) => {
    const errors = attachPageErrorCollector(page);

    await page.goto('/interpreter.html');
    await expect(page.locator('#topMicBtn')).toBeVisible();
    await expect(page.locator('#botMicBtn')).toBeVisible();

    await page.goto('/ai-chat.html');
    await expect(page.locator('#aiSendBtn')).toBeVisible();
    await page.click('#aiResetBtn');

    await page.goto('/documents.html');
    await expect(page.locator('#docFile')).toHaveAttribute('accept', /\.docx.*\.xlsx.*\.pptx/);
    await page.click('#translateTextBtn'); // Ô rỗng phải nhắc nhẹ, không crash
    await expect(page.locator('#textLatencyBadge')).toContainText('nhập');

    await page.goto('/dashboard.html');
    await expect(page.locator('body')).toBeVisible();

    await page.goto('/admin.html');
    await expect(page.locator('body')).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('Chủ phòng tạo Biên bản AI, Kick khách (thu hồi token) và quản lý Glossary trên Dashboard', async ({ browser }) => {
    const hostCtx = await browser.newContext();
    const guestCtx = await browser.newContext();
    const hostPage = await hostCtx.newPage();
    const guestPage = await guestCtx.newPage();
    const hostErrors = attachPageErrorCollector(hostPage);
    const guestErrors = attachPageErrorCollector(guestPage);

    // 1. Đăng ký tài khoản trên trình duyệt Chủ phòng -> kiểm tra Dashboard Glossary CRUD
    const email = `dash_${Date.now()}@example.com`;
    await hostPage.goto('/');
    await hostPage.click('#authHeaderBtn');
    await hostPage.click('#authTabRegister');
    await hostPage.fill('#authNameInput', 'Host Glossary');
    await hostPage.fill('#authEmailInput', email);
    await hostPage.fill('#authPasswordInput', 'secret123');
    await hostPage.click('#authSubmitBtn');
    await expect(hostPage.locator('#authModal')).toBeHidden();

    await hostPage.goto('/dashboard.html');
    await expect(hostPage.locator('#dashGlossaryPanel')).toBeVisible();
    await hostPage.fill('#glossNameInput', 'Dự án E2E');
    await hostPage.fill('#glossContentInput', '検収 = nghiệm thu\n進捗 = tiến độ');
    await hostPage.click('#glossSaveBtn');
    await expect(hostPage.locator('#glossaryList')).toContainText('Dự án E2E');

    // Tải lại trang xác nhận lưu bền vững trên D1, rồi xóa có confirm
    await hostPage.reload();
    await expect(hostPage.locator('#glossaryList')).toContainText('Dự án E2E');
    hostPage.once('dialog', (d) => d.accept());
    await hostPage.click('#glossaryList button:has-text("Xóa")');
    await expect(hostPage.locator('#glossaryList')).not.toContainText('Dự án E2E');

    // Kiểm tra Bộ nhớ huấn luyện (Translation Memory) + Xuất Fine-tune JSONL trên Dashboard
    await expect(hostPage.locator('#dashMemoryPanel')).toBeVisible();
    await hostPage.fill('#memSourceInput', 'Để bên em cân đối lại');
    await hostPage.fill('#memTargetInput', '社内で調整のうえ改めてご連絡いたします。');
    await hostPage.fill('#memNoteInput', 'Thương lượng lịch họp');
    await hostPage.click('#memSaveBtn');
    await expect(hostPage.locator('#memoryList')).toContainText('社内で調整のうえ改めてご連絡いたします。');
    const expRes = await hostCtx.request.get('/api/me/memory/export');
    expect(expRes.ok()).toBeTruthy();
    const expText = await expRes.text();
    expect(expText).toContain('社内で調整のうえ改めてご連絡いたします。');

    // 2. Tạo phòng họp công khai -> Khách vào phòng -> Chủ phòng mở Biên bản AI -> Kick khách
    await hostPage.goto('/');
    await hostPage.fill('#createNameInput', 'Host Kick');
    await hostPage.click('#createRoomForm button[type="submit"]');
    await hostPage.waitForURL(/\/room(\.html)?\?code=/);
    const roomCode = new URL(hostPage.url()).searchParams.get('code');
    await expect(hostPage.locator('#wsStatus')).toContainText('Đã kết nối');

    await guestPage.goto(`/room.html?code=${encodeURIComponent(roomCode)}&name=GuestKick`);
    await expect(guestPage.locator('#wsStatus')).toContainText('Đã kết nối');
    const guestOldToken = await guestPage.evaluate((c) => sessionStorage.getItem('jpvn.token.' + c) || '', roomCode);
    expect(guestOldToken).not.toBe('');

    // Gửi 1 câu, thử nút "Sửa nghĩa" để AI tự học ngay trong phòng họp, rồi mở Biên bản AI
    await hostPage.fill('#quickTextInput', 'Xin chào');
    await hostPage.click('#quickSendBtn');
    await expect(hostPage.locator('#captionsList .cap-row').first()).toContainText('Xin chào');

    await hostPage.locator('#captionsList .cap-row .cap-correct-btn').first().click();
    await expect(hostPage.locator('#correctCaptionModal')).toBeVisible();
    await hostPage.fill('#correctTargetInput', 'お世話になっております。');
    await hostPage.click('#saveCorrectCaptionBtn');
    await expect(hostPage.locator('#correctCaptionModal')).toBeHidden();
    await expect(hostPage.locator('#captionsList .cap-row').first()).toContainText('お世話になっております。');

    await hostPage.click('#summaryAiBtn');
    await expect(hostPage.locator('#summaryModal')).toBeVisible();
    await expect(hostPage.locator('#downloadSummaryMdBtn')).toBeEnabled({ timeout: 20000 });
    await expect(hostPage.locator('#exportSummaryPdfBtn')).toBeEnabled();
    await hostPage.click('#closeSummaryModalBtn');

    // Chủ phòng Kick khách -> token cũ của khách bị thu hồi 401
    guestPage.once('dialog', (d) => d.accept());
    hostPage.once('dialog', (d) => d.accept());
    await hostPage.click('#moreDockBtn');
    await hostPage.click('#hostKickBtn');
    await expect(hostPage.locator('#mediaAlert')).toContainText('đã mời thành viên rời khỏi phòng', { ignoreCase: true });

    const kickedRes = await guestCtx.request.get(`/api/rooms/${encodeURIComponent(roomCode)}/transcript.txt?token=${encodeURIComponent(guestOldToken)}`);
    expect(kickedRes.status()).toBe(401);

    // Đóng phòng sạch sẽ
    await hostPage.click('#leaveRoomBtn');
    await hostPage.click('#hostCloseRoomBtn');
    await hostPage.waitForURL(/\/ended(\.html)?/);

    expect(hostErrors).toEqual([]);
    expect(guestErrors).toEqual([]);
    await hostCtx.close();
    await guestCtx.close();
  });

  test('Dịch file Word (.docx) giữ nguyên bố cục qua JSZip trên documents.html', async ({ page }) => {
    const errors = attachPageErrorCollector(page);

    // Tạo 1 file .docx tối giản hợp lệ (ZIP STORE) chứa word/document.xml
    const buildMinimalDocx = (xmlText) => {
      const files = [
        {
          name: '[Content_Types].xml',
          data: Buffer.from('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
        },
        { name: 'word/document.xml', data: Buffer.from(xmlText, 'utf8') },
      ];
      const crc32 = (buf) => {
        let c = 0xffffffff;
        for (let i = 0; i < buf.length; i++) {
          c ^= buf[i];
          for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & (-(c & 1)));
        }
        return (c ^ 0xffffffff) >>> 0;
      };
      const localParts = [];
      const centralParts = [];
      let offset = 0;
      for (const f of files) {
        const nameBuf = Buffer.from(f.name, 'utf8');
        const crc = crc32(f.data);
        const lh = Buffer.alloc(30);
        lh.writeUInt32LE(0x04034b50, 0);
        lh.writeUInt16LE(20, 4);
        lh.writeUInt16LE(0, 6);
        lh.writeUInt16LE(0, 8);
        lh.writeUInt32LE(crc, 14);
        lh.writeUInt32LE(f.data.length, 18);
        lh.writeUInt32LE(f.data.length, 22);
        lh.writeUInt16LE(nameBuf.length, 26);
        localParts.push(lh, nameBuf, f.data);

        const ch = Buffer.alloc(46);
        ch.writeUInt32LE(0x02014b50, 0);
        ch.writeUInt16LE(20, 4);
        ch.writeUInt16LE(20, 6);
        ch.writeUInt16LE(0, 8);
        ch.writeUInt16LE(0, 10);
        ch.writeUInt32LE(crc, 16);
        ch.writeUInt32LE(f.data.length, 20);
        ch.writeUInt32LE(f.data.length, 24);
        ch.writeUInt16LE(nameBuf.length, 28);
        ch.writeUInt32LE(offset, 42);
        centralParts.push(ch, nameBuf);
        offset += 30 + nameBuf.length + f.data.length;
      }
      const centralSize = centralParts.reduce((s, b) => s + b.length, 0);
      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(0x06054b50, 0);
      eocd.writeUInt16LE(files.length, 8);
      eocd.writeUInt16LE(files.length, 10);
      eocd.writeUInt32LE(centralSize, 12);
      eocd.writeUInt32LE(offset, 16);
      return Buffer.concat([...localParts, ...centralParts, eocd]);
    };

    const docxBuf = buildMinimalDocx(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Xin chào</w:t></w:r></w:p></w:body></w:document>',
    );

    await page.goto('/documents.html');
    await page.setInputFiles('#docFile', {
      name: 'hop-dong.docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      buffer: docxBuf,
    });
    await page.click('#docSubmitBtn');
    await expect(page.locator('#docResult')).toBeVisible({ timeout: 25000 });
    await expect(page.locator('#resFileName')).toHaveText('hop-dong_ja.docx');
    await expect(page.locator('#resSegments')).toHaveText('1');
    expect(errors).toEqual([]);
  });
});
