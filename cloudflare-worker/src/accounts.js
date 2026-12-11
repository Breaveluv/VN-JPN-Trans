// Tài khoản người dùng & phiên đăng nhập
// - Phần "store" chạy trong instance Durable Object "__USERS__"
// - Phần "routes" chạy ở Worker: /api/auth/*
import {
  PLAN_LIMITS, SESSION_TTL_SECONDS, SESSION_COOKIE,
  jsonResponse, normalizePlan, hashUserPassword, safeEqual, randomToken,
  readCookie, sessionCookie,
} from './utils.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function publicUser(u) {
  if (!u) return null;
  return {
    email: u.email,
    name: u.name,
    plan: normalizePlan(u.plan),
    maxMinutes: PLAN_LIMITS[normalizePlan(u.plan)],
    createdAt: u.createdAt,
  };
}

// ================= Store (Durable Object) =================

async function createSession(storage, email) {
  const token = randomToken(32);
  await storage.put(`session:${token}`, { email, expiresAt: Date.now() + SESSION_TTL_SECONDS * 1000 });
  return token;
}

async function userFromToken(storage, token) {
  if (!token) return null;
  const s = await storage.get(`session:${token}`);
  if (!s) return null;
  if (s.expiresAt < Date.now()) {
    await storage.delete(`session:${token}`);
    return null;
  }
  return (await storage.get(`user:${s.email}`)) || null;
}

export async function handleAccountStore(hub, request, path) {
  const storage = hub.state.storage;
  const body = await request.json().catch(() => ({}));

  if (path === '/acct-register') {
    const email = String(body.email || '').trim().toLowerCase();
    const name = String(body.name || '').trim().slice(0, 40);
    const password = String(body.password || '');
    if (!EMAIL_RE.test(email)) return jsonResponse({ error: 'Email không hợp lệ.' }, 400);
    if (!name) return jsonResponse({ error: 'Vui lòng nhập tên hiển thị.' }, 400);
    if (password.length < 6) return jsonResponse({ error: 'Mật khẩu cần tối thiểu 6 ký tự.' }, 400);
    if (await storage.get(`user:${email}`)) return jsonResponse({ error: 'Email này đã được đăng ký.' }, 409);
    const hashed = await hashUserPassword(password);
    const user = {
      email, name, plan: 'free', createdAt: Date.now(),
      passHash: hashed.hash, passSalt: hashed.salt, passIter: hashed.iterations,
    };
    await storage.put(`user:${email}`, user);
    const token = await createSession(storage, email);
    return jsonResponse({ user: publicUser(user), token });
  }

  if (path === '/acct-login') {
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const user = await storage.get(`user:${email}`);
    // Vẫn băm khi không có user để thời gian phản hồi tương đương (tránh dò email tồn tại)
    const hashed = await hashUserPassword(password, user?.passSalt || '00'.repeat(16), user?.passIter || 10000);
    if (!user || !safeEqual(hashed.hash, user.passHash)) {
      return jsonResponse({ error: 'Email hoặc mật khẩu không đúng.' }, 401);
    }
    const token = await createSession(storage, email);
    return jsonResponse({ user: publicUser(user), token });
  }

  if (path === '/acct-session') {
    const user = await userFromToken(storage, body.token);
    return user ? jsonResponse({ user: publicUser(user) }) : jsonResponse({ user: null }, 401);
  }

  if (path === '/acct-logout') {
    if (body.token) await storage.delete(`session:${body.token}`);
    return jsonResponse({ ok: true });
  }

  if (path === '/acct-plan') {
    const user = await userFromToken(storage, body.token);
    if (!user) return jsonResponse({ error: 'Vui lòng đăng nhập để nâng cấp gói.' }, 401);
    user.plan = normalizePlan(body.plan);
    user.planUpdatedAt = Date.now();
    await storage.put(`user:${user.email}`, user);
    return jsonResponse({ user: publicUser(user) });
  }

  return jsonResponse({ error: 'Not found' }, 404);
}

// ================= Routes (Worker) =================

function usersStub(env) {
  return env.ROOM_HUB.get(env.ROOM_HUB.idFromName('__USERS__'));
}

async function callStore(env, action, payload) {
  const res = await usersStub(env).fetch(`https://room/acct-${action}`, {
    method: 'POST',
    body: JSON.stringify(payload || {}),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

/** Lấy người dùng đang đăng nhập từ cookie phiên (null nếu là khách). */
export async function getSessionUser(request, env) {
  const token = readCookie(request, SESSION_COOKIE);
  if (!token) return null;
  const { status, data } = await callStore(env, 'session', { token });
  return status === 200 ? data.user : null;
}

export async function handleAuthRoutes(request, env, path) {
  if (!path.startsWith('/api/auth/')) return null;
  const action = path.slice('/api/auth/'.length);
  const token = readCookie(request, SESSION_COOKIE);

  if (action === 'me' && request.method === 'GET') {
    if (!token) return jsonResponse({ user: null });
    const { status, data } = await callStore(env, 'session', { token });
    return jsonResponse({ user: status === 200 ? data.user : null });
  }

  if ((action === 'register' || action === 'login') && request.method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const { status, data } = await callStore(env, action, body);
    if (status !== 200) return jsonResponse({ error: data.error || 'Không thể xử lý yêu cầu.' }, status);
    return jsonResponse({ user: data.user }, 200, { 'set-cookie': sessionCookie(data.token, request) });
  }

  if (action === 'logout' && request.method === 'POST') {
    if (token) await callStore(env, 'logout', { token });
    return jsonResponse({ ok: true }, 200, { 'set-cookie': sessionCookie('', request, 0) });
  }

  if (action === 'plan' && request.method === 'POST') {
    // Chế độ demo: kích hoạt gói ngay, chưa tích hợp cổng thanh toán thật
    const body = await request.json().catch(() => ({}));
    const { status, data } = await callStore(env, 'plan', { token, plan: body.plan });
    if (status !== 200) return jsonResponse({ error: data.error || 'Không thể nâng cấp gói.' }, status);
    return jsonResponse({ user: data.user });
  }

  return jsonResponse({ error: 'Not found' }, 404);
}
