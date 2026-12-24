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

    // Đổi giao diện Sáng <-> Tối
    const themeBtn = page.locator('#themeToggleBtn');
    await expect(themeBtn).toBeVisible();
    await themeBtn.click();
    await expect(page.locator('body')).not.toHaveClass(/theme-light/);
    await themeBtn.click();
    await expect(page.locator('body')).toHaveClass(/theme-light/);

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
});
