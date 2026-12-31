// Thanh toán gói người dùng qua VietQR & Webhook tự động (F20)
import {
  jsonResponse, safeEqual, readJsonBody,
} from './utils.js';
import {
  buildBillingOrder, validateOrderCompletion, computeNextPlanExpiry, toBillingStatusDto,
} from './account-domain.js';
import { d1BillingAction } from './d1-store.js';

export async function handleBillingStore(hub, request, path) {
  const storage = hub.state.storage;
  const body = await request.json().catch(() => ({}));

  if (path === '/bill-create') {
    const created = buildBillingOrder(body, Date.now());
    if (!created.ok) return jsonResponse({ error: created.error }, created.status);
    await storage.put(`order:${created.order.orderId}`, created.order);
    return jsonResponse({ ok: true, order: created.order });
  }

  if (path === '/bill-complete') {
    const orderId = String(body.orderId || '').trim().toUpperCase();
    const order = await storage.get(`order:${orderId}`);
    const check = validateOrderCompletion(order, body);
    if (!check.ok) return jsonResponse({ error: check.error }, check.status);
    if (check.alreadyPaid) {
      return jsonResponse({ ok: true, alreadyPaid: true, order, plan: order.plan });
    }
    const now = Date.now();
    order.status = 'paid';
    order.paidAt = now;
    await storage.put(`order:${orderId}`, order);
    const user = await storage.get(`user:${order.email}`);
    if (user) {
      user.plan = order.plan;
      user.planUpdatedAt = now;
      user.planExpiresAt = computeNextPlanExpiry(user.planExpiresAt, now);
      await storage.put(`user:${order.email}`, user);
    }
    return jsonResponse({ ok: true, order, plan: order.plan });
  }

  if (path === '/bill-status') {
    const orderId = String(body.orderId || '').trim().toUpperCase();
    const order = await storage.get(`order:${orderId}`);
    if (!order) return jsonResponse({ error: 'Không tìm thấy đơn hàng.' }, 404);
    if (body.expectedEmail && String(order.email || '').toLowerCase() !== String(body.expectedEmail).toLowerCase()) {
      return jsonResponse({ error: 'Bạn không có quyền xem đơn hàng này.' }, 403);
    }
    return jsonResponse(toBillingStatusDto(order));
  }

  return jsonResponse({ error: 'Not found' }, 404);
}

async function callBillingStore(env, action, payload = {}) {
  if (env?.DB) {
    try {
      const r = await d1BillingAction(env.DB, action, payload);
      return jsonResponse(r.data, r.status);
    } catch (err) {
      console.warn('D1 billing fallback to DO:', err?.message || err);
    }
  }
  const users = env.ROOM_HUB.get(env.ROOM_HUB.idFromName('__USERS__'));
  return users.fetch(`https://room/bill-${action}`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function handleBillingRoutes(request, env, path, getSessionUser) {
  if (!path.startsWith('/api/billing/')) return null;
  const action = path.slice('/api/billing/'.length);

  if (action === 'checkout' && request.method === 'POST') {
    const user = await getSessionUser(request, env);
    if (!user) return jsonResponse({ error: 'Vui lòng đăng nhập trước khi thanh toán nâng cấp gói.' }, 401);
    if (env.BILLING_WEBHOOK_SECRET && (!env.VIETQR_BANK || !env.VIETQR_ACCOUNT)) {
      return jsonResponse({ error: 'Cổng thanh toán VietQR chưa được cấu hình số tài khoản nhận tiền.' }, 503);
    }
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return jsonResponse({ error: parsed.error }, parsed.status);
    const body = parsed.data;
    return callBillingStore(env, 'create', {
      email: user.email,
      plan: body.plan,
      bank: env.VIETQR_BANK || 'MB',
      account: env.VIETQR_ACCOUNT || '0000123456789',
      accountName: env.VIETQR_ACCOUNT_NAME || 'NGUYEN VIET NAM',
    });
  }

  if (action === 'webhook' && request.method === 'POST') {
    const secret = env.BILLING_WEBHOOK_SECRET || '';
    if (!secret) {
      return jsonResponse({ error: 'Webhook thanh toán đang khóa: chưa cấu hình BILLING_WEBHOOK_SECRET.' }, 503);
    }
    const provided = request.headers.get('x-billing-secret') || request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') || '';
    if (!provided || !safeEqual(provided, secret)) {
      return jsonResponse({ error: 'Sai chữ ký webhook thanh toán.' }, 401);
    }
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return jsonResponse({ error: parsed.error }, parsed.status);
    const body = parsed.data;
    const rawNote = String(body.orderId || body.content || body.description || '');
    const m = rawNote.toUpperCase().match(/JPVN[A-F0-9]{8}/);
    const orderId = m ? m[0] : String(body.orderId || '').trim().toUpperCase();
    if (!orderId) return jsonResponse({ error: 'Thiếu mã đơn hàng JPVN.' }, 400);
    const paidAmount = Number(body.transferAmount ?? body.amount ?? body.money);
    if (!Number.isFinite(paidAmount) || paidAmount <= 0) {
      return jsonResponse({ error: 'Thiếu hoặc sai định dạng số tiền thanh toán trong webhook.' }, 400);
    }
    return callBillingStore(env, 'complete', { orderId, verifyAmount: true, paidAmount });
  }

  if (action === 'status' && request.method === 'GET') {
    const user = await getSessionUser(request, env);
    if (!user) return jsonResponse({ error: 'Vui lòng đăng nhập.' }, 401);
    const url = new URL(request.url);
    const orderId = String(url.searchParams.get('orderId') || '').trim().toUpperCase();
    if (!orderId) return jsonResponse({ error: 'Thiếu mã đơn hàng.' }, 400);
    return callBillingStore(env, 'status', { orderId, expectedEmail: user.email });
  }

  if (action === 'confirm-demo' && request.method === 'POST') {
    if (env.BILLING_WEBHOOK_SECRET) {
      return jsonResponse({ error: 'Chế độ xác nhận demo đã tắt khi chạy thanh toán thật.' }, 403);
    }
    const user = await getSessionUser(request, env);
    if (!user) return jsonResponse({ error: 'Vui lòng đăng nhập.' }, 401);
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return jsonResponse({ error: parsed.error }, parsed.status);
    return callBillingStore(env, 'complete', { orderId: parsed.data.orderId, expectedEmail: user.email });
  }

  return jsonResponse({ error: 'Not found' }, 404);
}
