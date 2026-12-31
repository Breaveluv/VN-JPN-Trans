// Logic miền nghiệp vụ dùng chung giữa Cloudflare D1 và Durable Object (Tài khoản, Lịch sử, Glossary, Bộ nhớ dịch, Thanh toán VietQR)
import {
  PLAN_LIMITS, PLAN_PRICES_VND, BLOCKED_CONTENT,
  normalizePlan, normalizeLang, oppositeLang, normalizeTone, randomToken,
} from './utils.js';

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const SAFE_ID_RE = /[^A-Za-z0-9_-]/g;

export function isValidEmail(email) {
  return EMAIL_RE.test(String(email || '').trim().toLowerCase());
}

export function effectivePlanForUser(u, now = Date.now()) {
  if (!u) return 'free';
  const base = normalizePlan(u.plan);
  if (base !== 'free' && u.planExpiresAt && Number(u.planExpiresAt) < now) {
    return 'free';
  }
  return base;
}

export function publicUser(u, now = Date.now()) {
  if (!u) return null;
  const plan = effectivePlanForUser(u, now);
  return {
    email: u.email,
    name: u.name,
    plan,
    maxMinutes: PLAN_LIMITS[plan],
    planExpiresAt: plan !== 'free' ? (u.planExpiresAt || null) : null,
    createdAt: u.createdAt,
  };
}

export function validateRegistration(body = {}) {
  const email = String(body.email || '').trim().toLowerCase();
  const name = String(body.name || '').trim().slice(0, 40);
  const password = String(body.password || '');
  if (!EMAIL_RE.test(email)) return { ok: false, status: 400, error: 'Email không hợp lệ.' };
  if (!name) return { ok: false, status: 400, error: 'Vui lòng nhập tên hiển thị.' };
  if (password.length < 6) return { ok: false, status: 400, error: 'Mật khẩu cần tối thiểu 6 ký tự.' };
  return { ok: true, email, name, password };
}

export function mergeHistoryItem(item = {}, existing = null, now = Date.now()) {
  const incomingSummary = String(item.summaryVi || '').trim();
  const incomingMarkdown = String(item.markdown || '').trim();
  const incomingTitle = String(item.title || '').trim();
  const prevTitle = existing?.title || '';
  const prevMarkdown = existing?.markdown || '';
  const prevSummary = existing?.summaryVi ?? existing?.summary_vi ?? '';
  const prevDur = Number(existing?.durationSeconds ?? existing?.duration_seconds) || 0;
  const prevCnt = Number(existing?.transcriptCount ?? existing?.transcript_count) || 0;

  return {
    code: item.code,
    title: (incomingMarkdown || !prevMarkdown)
      ? (incomingTitle || prevTitle || `Phòng ${item.code}`)
      : (prevTitle || incomingTitle || `Phòng ${item.code}`),
    language: String(item.language || existing?.language || 'Tiếng Việt'),
    durationSeconds: Math.max(Number(item.durationSeconds) || 0, prevDur),
    transcriptCount: Math.max(Number(item.transcriptCount) || 0, prevCnt),
    summaryVi: incomingSummary || prevSummary || '',
    markdown: incomingMarkdown || prevMarkdown || '',
    savedAt: now,
  };
}

export function sanitizeItemId(rawId) {
  const clean = String(rawId || '').trim().replace(SAFE_ID_RE, '').slice(0, 64);
  return clean || randomToken(8);
}

export function validateGlossaryPayload(body = {}) {
  const name = String(body.name || '').trim().slice(0, 60);
  const content = String(body.content || '').trim().slice(0, 8000);
  if (!name || !content) {
    return { ok: false, status: 400, error: 'Vui lòng nhập tên bộ từ điển và danh sách thuật ngữ.' };
  }
  return { ok: true, id: sanitizeItemId(body.id), name, content };
}

export function parseMemoryBatch(body = {}, now = Date.now()) {
  const rawItems = Array.isArray(body.items) ? body.items.slice(0, 100) : [body];
  const entries = [];
  for (const entry of rawItems) {
    if (!entry || typeof entry !== 'object') continue;
    const src = normalizeLang(entry.sourceLang || 'vi');
    const dst = entry.targetLang ? normalizeLang(entry.targetLang) : oppositeLang(src);
    if (src === dst) {
      return { ok: false, status: 400, error: 'Ngôn ngữ gốc và ngôn ngữ đích phải khác nhau.' };
    }
    const tone = normalizeTone(entry.tone);
    const sourceText = String(entry.sourceText || '').trim().slice(0, 500);
    const correctedText = String(entry.correctedText || '').trim().slice(0, 800);
    const contextNote = String(entry.contextNote || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 200);
    if (!sourceText || !correctedText) continue;
    if (BLOCKED_CONTENT.test(sourceText) || BLOCKED_CONTENT.test(correctedText) || (contextNote && BLOCKED_CONTENT.test(contextNote))) {
      return { ok: false, status: 400, error: 'Nội dung huấn luyện chứa từ ngữ không hợp lệ.' };
    }
    entries.push({
      id: sanitizeItemId(entry.id),
      sourceLang: src,
      targetLang: dst,
      tone,
      sourceText,
      correctedText,
      contextNote,
      updatedAt: now + entries.length,
    });
  }
  if (!entries.length) {
    return { ok: false, status: 400, error: 'Vui lòng nhập đầy đủ câu gốc và bản dịch đúng ý.' };
  }
  return { ok: true, entries };
}

export function buildBillingOrder(body = {}, now = Date.now()) {
  const email = String(body.email || '').trim().toLowerCase();
  const plan = normalizePlan(body.plan);
  const amount = PLAN_PRICES_VND[plan] || 0;
  if (!email || amount <= 0) {
    return { ok: false, status: 400, error: 'Vui lòng chọn gói Pro hoặc Business sau khi đăng nhập.' };
  }
  const orderId = `JPVN${randomToken(4).toUpperCase()}`;
  const bank = body.bank || 'MB';
  const account = body.account || '0000123456789';
  const accountName = body.accountName || 'NGUYEN VIET NAM';
  const transferNote = `${orderId} ${plan.toUpperCase()}`;
  const qrUrl = `https://img.vietqr.io/image/${encodeURIComponent(bank)}-${encodeURIComponent(account)}-compact2.png?amount=${amount}&addInfo=${encodeURIComponent(transferNote)}&accountName=${encodeURIComponent(accountName)}`;
  return {
    ok: true,
    order: { orderId, email, plan, amount, transferNote, qrUrl, status: 'pending', createdAt: now },
  };
}

export function validateOrderCompletion(order, body = {}) {
  if (!order) return { ok: false, status: 404, error: 'Không tìm thấy đơn hàng.' };
  if (body.expectedEmail && String(order.email || '').toLowerCase() !== String(body.expectedEmail).toLowerCase()) {
    return { ok: false, status: 403, error: 'Bạn không có quyền xác nhận đơn hàng này.' };
  }
  if (order.status === 'paid') {
    return { ok: true, alreadyPaid: true };
  }
  if (body.verifyAmount) {
    const paidAmount = Number(body.paidAmount);
    if (!Number.isFinite(paidAmount) || paidAmount < Number(order.amount || 0)) {
      return { ok: false, status: 400, error: 'Số tiền chuyển khoản chưa đủ để kích hoạt gói.' };
    }
  }
  return { ok: true, alreadyPaid: false };
}

export function computeNextPlanExpiry(currentExpiresAt, now = Date.now()) {
  const baseExpiry = Math.max(now, Number(currentExpiresAt) || 0);
  return baseExpiry + 30 * 24 * 60 * 60 * 1000;
}

export function toBillingStatusDto(order) {
  return {
    ok: true,
    orderId: order.orderId,
    status: order.status,
    plan: order.plan,
    amount: Number(order.amount),
    paidAt: order.paidAt ? Number(order.paidAt) : null,
  };
}
