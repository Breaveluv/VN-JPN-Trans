// Tài khoản người dùng & phiên đăng nhập
// - Phần "store" chạy trong instance Durable Object "__USERS__"
// - Phần "routes" chạy ở Worker: /api/auth/*
import {
  PLAN_LIMITS, SESSION_TTL_SECONDS, SESSION_COOKIE, BLOCKED_CONTENT,
  jsonResponse, normalizePlan, normalizeLang, hashUserPassword, safeEqual, randomToken,
  readCookie, sessionCookie,
} from './utils.js';
import { d1AccountAction } from './d1-store.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function effectivePlanForUser(u, now = Date.now()) {
  if (!u) return 'free';
  const base = normalizePlan(u.plan);
  if (base !== 'free' && u.planExpiresAt && Number(u.planExpiresAt) < now) {
    return 'free';
  }
  return base;
}

function publicUser(u) {
  if (!u) return null;
  const plan = effectivePlanForUser(u);
  return {
    email: u.email,
    name: u.name,
    plan,
    maxMinutes: PLAN_LIMITS[plan],
    planExpiresAt: plan !== 'free' ? (u.planExpiresAt || null) : null,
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
    const hashed = await hashUserPassword(password, user?.passSalt || '00'.repeat(16), user?.passIter || 100000);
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

  if (path === '/acct-history-add') {
    const user = await userFromToken(storage, body.token);
    if (!user) return jsonResponse({ ok: false }, 401);
    const key = `history:${user.email}`;
    const list = (await storage.get(key)) || [];
    const item = body.item || {};
    if (!item.code) return jsonResponse({ ok: false }, 400);
    const existing = list.find((x) => x.code === item.code) || null;
    const filtered = list.filter((x) => x.code !== item.code);
    const incomingSummary = String(item.summaryVi || '').trim();
    const incomingMarkdown = String(item.markdown || '').trim();
    const incomingTitle = String(item.title || '').trim();
    filtered.unshift({
      code: item.code,
      title: (incomingMarkdown || !existing?.markdown)
        ? (incomingTitle || existing?.title || `Phòng ${item.code}`)
        : (existing.title || incomingTitle || `Phòng ${item.code}`),
      language: String(item.language || existing?.language || 'Tiếng Việt'),
      durationSeconds: Math.max(Number(item.durationSeconds) || 0, Number(existing?.durationSeconds) || 0),
      transcriptCount: Math.max(Number(item.transcriptCount) || 0, Number(existing?.transcriptCount) || 0),
      summaryVi: incomingSummary || existing?.summaryVi || '',
      markdown: incomingMarkdown || existing?.markdown || '',
      savedAt: Date.now(),
    });
    await storage.put(key, filtered.slice(0, 30));
    return jsonResponse({ ok: true, count: Math.min(30, filtered.length) });
  }

  if (path === '/acct-history-list') {
    const user = await userFromToken(storage, body.token);
    if (!user) return jsonResponse({ error: 'Vui lòng đăng nhập để xem lịch sử.' }, 401);
    const list = (await storage.get(`history:${user.email}`)) || [];
    return jsonResponse({ user: publicUser(user), history: list });
  }

  if (path === '/acct-glossary-list') {
    const user = await userFromToken(storage, body.token);
    if (!user) return jsonResponse({ error: 'Vui lòng đăng nhập để dùng Thư viện Glossary.' }, 401);
    const list = (await storage.get(`glossaries:${user.email}`)) || [];
    return jsonResponse({ glossaries: list });
  }

  if (path === '/acct-glossary-save') {
    const user = await userFromToken(storage, body.token);
    if (!user) return jsonResponse({ error: 'Vui lòng đăng nhập để lưu Glossary.' }, 401);
    const name = String(body.name || '').trim().slice(0, 60);
    const content = String(body.content || '').trim().slice(0, 8000);
    if (!name || !content) return jsonResponse({ error: 'Vui lòng nhập tên bộ từ điển và danh sách thuật ngữ.' }, 400);
    const key = `glossaries:${user.email}`;
    const list = (await storage.get(key)) || [];
    const id = String(body.id || '').trim() || randomToken(8);
    const next = list.filter((g) => g.id !== id);
    next.unshift({ id, name, content, updatedAt: Date.now() });
    await storage.put(key, next.slice(0, 20));
    return jsonResponse({ ok: true, glossaries: next.slice(0, 20) });
  }

  if (path === '/acct-glossary-delete') {
    const user = await userFromToken(storage, body.token);
    if (!user) return jsonResponse({ error: 'Vui lòng đăng nhập.' }, 401);
    const id = String(body.id || '').trim();
    const key = `glossaries:${user.email}`;
    const list = ((await storage.get(key)) || []).filter((g) => g.id !== id);
    await storage.put(key, list);
    return jsonResponse({ ok: true, glossaries: list });
  }

  if (path === '/acct-memory-list') {
    const user = await userFromToken(storage, body.token);
    if (!user) return jsonResponse({ error: 'Vui lòng đăng nhập để dùng Bộ nhớ dịch.' }, 401);
    const items = (await storage.get(`memory:${user.email}`)) || [];
    return jsonResponse({ items });
  }

  if (path === '/acct-memory-save') {
    const user = await userFromToken(storage, body.token);
    if (!user) return jsonResponse({ error: 'Vui lòng đăng nhập để lưu Bộ nhớ dịch.' }, 401);
    const key = `memory:${user.email}`;
    let list = (await storage.get(key)) || [];
    const rawItems = Array.isArray(body.items) ? body.items.slice(0, 50) : [body];
    let savedCount = 0;
    const now = Date.now();
    for (const entry of rawItems) {
      if (!entry || typeof entry !== 'object') continue;
      const src = normalizeLang(entry.sourceLang || 'vi');
      const dst = normalizeLang(entry.targetLang || (src === 'ja' ? 'vi' : 'ja'));
      const rawTone = String(entry.tone || 'polite').trim().toLowerCase();
      const tone = (rawTone === 'keigo' || rawTone === 'formal') ? 'keigo' : (rawTone === 'casual' ? 'casual' : 'polite');
      const sourceText = String(entry.sourceText || '').trim().slice(0, 500);
      const correctedText = String(entry.correctedText || '').trim().slice(0, 800);
      const contextNote = String(entry.contextNote || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 200);
      if (!sourceText || !correctedText) continue;
      if (BLOCKED_CONTENT.test(sourceText) || BLOCKED_CONTENT.test(correctedText)) {
        return jsonResponse({ error: 'Nội dung huấn luyện chứa từ ngữ không hợp lệ.' }, 400);
      }
      const id = String(entry.id || '').trim() || randomToken(8);
      list = list.filter((m) => m.id !== id);
      list.unshift({ id, sourceLang: src, targetLang: dst, tone, sourceText, correctedText, contextNote, updatedAt: now + savedCount });
      savedCount++;
    }
    if (savedCount === 0) {
      return jsonResponse({ error: 'Vui lòng nhập đầy đủ câu gốc và bản dịch đúng ý.' }, 400);
    }
    list = list.slice(0, 100);
    await storage.put(key, list);
    return jsonResponse({ ok: true, savedCount, items: list });
  }

  if (path === '/acct-memory-delete') {
    const user = await userFromToken(storage, body.token);
    if (!user) return jsonResponse({ error: 'Vui lòng đăng nhập.' }, 401);
    const id = String(body.id || '').trim();
    const key = `memory:${user.email}`;
    const items = ((await storage.get(key)) || []).filter((m) => m.id !== id);
    await storage.put(key, items);
    return jsonResponse({ ok: true, items });
  }

  if (path === '/acct-oauth-upsert') {
    const email = String(body.email || '').trim().toLowerCase();
    const name = String(body.name || '').trim().slice(0, 40) || email.split('@')[0];
    if (!EMAIL_RE.test(email)) return jsonResponse({ error: 'Email Google không hợp lệ.' }, 400);
    let user = await storage.get(`user:${email}`);
    if (!user) {
      user = { email, name, plan: 'free', provider: 'google', createdAt: Date.now() };
      await storage.put(`user:${email}`, user);
    }
    const token = await createSession(storage, email);
    return jsonResponse({ user: publicUser(user), token });
  }

  if (path === '/acct-stats') {
    const map = await storage.list({ prefix: 'user:' });
    let freeCount = 0;
    let paidCount = 0;
    const now = Date.now();
    for (const u of map.values()) {
      const p = effectivePlanForUser(u, now);
      if (p === 'pro' || p === 'business') paidCount++;
      else freeCount++;
    }
    return jsonResponse({ totalUsers: map.size, freeUsers: freeCount, paidUsers: paidCount });
  }

  return jsonResponse({ error: 'Not found' }, 404);
}

// ================= Routes (Worker) =================

function usersStub(env) {
  return env.ROOM_HUB.get(env.ROOM_HUB.idFromName('__USERS__'));
}

async function callDoStore(env, action, payload) {
  const res = await usersStub(env).fetch(`https://room/acct-${action}`, {
    method: 'POST',
    body: JSON.stringify(payload || {}),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function backfillUserToD1(env, user, passwordPlain = '', existingToken = '') {
  if (!env?.DB || !user?.email) return;
  try {
    const now = Date.now();
    let passHash = null;
    let passSalt = null;
    let passIter = null;
    if (passwordPlain) {
      const h = await hashUserPassword(passwordPlain);
      passHash = h.hash;
      passSalt = h.salt;
      passIter = h.iterations;
    }
    await env.DB.prepare(
      `INSERT OR IGNORE INTO users (email, name, plan, provider, pass_hash, pass_salt, pass_iter, created_at, plan_expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      user.email, user.name || 'Người dùng', normalizePlan(user.plan),
      passwordPlain ? 'local' : 'google', passHash, passSalt, passIter,
      Number(user.createdAt) || now, user.planExpiresAt ? Number(user.planExpiresAt) : null,
    ).run();
    if (existingToken) {
      await env.DB.prepare('INSERT OR IGNORE INTO sessions (token, email, expires_at) VALUES (?, ?, ?)')
        .bind(existingToken, user.email, now + SESSION_TTL_SECONDS * 1000)
        .run();
      // Đồng bộ luôn lịch sử họp (meeting_history) và thư viện Glossary (glossaries) cũ từ DO __USERS__ sang D1
      if (env.ROOM_HUB) {
        const histRes = await callDoStore(env, 'history-list', { token: existingToken }).catch(() => ({ status: 0, data: {} }));
        if (histRes.status === 200 && Array.isArray(histRes.data?.history)) {
          for (const h of histRes.data.history) {
            if (!h?.code) continue;
            await env.DB.prepare(
              `INSERT OR IGNORE INTO meeting_history (email, code, title, language, duration_seconds, transcript_count, summary_vi, markdown, saved_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            ).bind(
              user.email, h.code, String(h.title || `Phòng ${h.code}`), String(h.language || 'Tiếng Việt'),
              Number(h.durationSeconds) || 0, Number(h.transcriptCount) || 0,
              String(h.summaryVi || ''), String(h.markdown || ''), Number(h.savedAt) || now,
            ).run().catch(() => {});
          }
        }
        const glossRes = await callDoStore(env, 'glossary-list', { token: existingToken }).catch(() => ({ status: 0, data: {} }));
        if (glossRes.status === 200 && Array.isArray(glossRes.data?.glossaries)) {
          for (const g of glossRes.data.glossaries) {
            if (!g?.id || !g?.name || !g?.content) continue;
            await env.DB.prepare(
              `INSERT OR IGNORE INTO glossaries (id, email, name, content, updated_at)
               VALUES (?, ?, ?, ?, ?)`,
            ).bind(g.id, user.email, String(g.name), String(g.content), Number(g.updatedAt) || now).run().catch(() => {});
          }
        }
      }
    }
  } catch (_) {}
}

export async function callAccountStore(env, action, payload = {}) {
  if (env?.DB) {
    try {
      const d1Res = await d1AccountAction(env.DB, action, payload);
      // Di chuyển không gián đoạn: nếu user/phiên cũ nằm ở DO __USERS__ trước khi bật D1 thì tự đồng bộ sang D1
      if (d1Res.status === 401 && (action === 'login' || action === 'session') && env.ROOM_HUB) {
        const legacy = await callDoStore(env, action, payload);
        if (legacy.status === 200 && legacy.data?.user) {
          await backfillUserToD1(
            env,
            legacy.data.user,
            action === 'login' ? String(payload.password || '') : '',
            action === 'session' ? String(payload.token || '') : String(legacy.data.token || ''),
          );
          if (action === 'login') {
            return d1AccountAction(env.DB, 'login', payload);
          }
          return legacy;
        }
      }
      return d1Res;
    } catch (err) {
      console.warn('D1 account fallback to DO:', err?.message || err);
    }
  }
  return callDoStore(env, action, payload);
}

async function callStore(env, action, payload) {
  return callAccountStore(env, action, payload);
}

export function isAdminEmail(email, env) {
  const target = String(email || '').trim().toLowerCase();
  if (!target) return false;
  const raw = String(env?.ADMIN_EMAILS || '').trim();
  if (!raw) return false;
  return raw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean).includes(target);
}

function attachAdminFlag(user, env) {
  if (!user) return null;
  return { ...user, isAdmin: isAdminEmail(user.email, env) };
}

/** Lấy người dùng đang đăng nhập từ cookie phiên (null nếu là khách). */
export async function getSessionUser(request, env) {
  const token = readCookie(request, SESSION_COOKIE);
  if (!token) return null;
  const { status, data } = await callStore(env, 'session', { token });
  return status === 200 ? attachAdminFlag(data.user, env) : null;
}

export async function handleAuthRoutes(request, env, path) {
  if (!path.startsWith('/api/auth/')) return null;
  const action = path.slice('/api/auth/'.length);
  const token = readCookie(request, SESSION_COOKIE);

  if (action === 'me' && request.method === 'GET') {
    if (!token) return jsonResponse({ user: null });
    const { status, data } = await callStore(env, 'session', { token });
    return jsonResponse({ user: status === 200 ? attachAdminFlag(data.user, env) : null });
  }

  if ((action === 'register' || action === 'login') && request.method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const { status, data } = await callStore(env, action, body);
    if (status !== 200) return jsonResponse({ error: data.error || 'Không thể xử lý yêu cầu.' }, status);
    return jsonResponse({ user: attachAdminFlag(data.user, env) }, 200, { 'set-cookie': sessionCookie(data.token, request) });
  }

  if (action === 'logout' && request.method === 'POST') {
    if (token) await callStore(env, 'logout', { token });
    return jsonResponse({ ok: true }, 200, { 'set-cookie': sessionCookie('', request, 0) });
  }

  if (action === 'google' && request.method === 'GET') {
    const urlObj = new URL(request.url);
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
      return Response.redirect(`${urlObj.origin}/?authError=google_unconfigured`, 302);
    }
    const state = randomToken(16);
    const redirectUri = `${urlObj.origin}/api/auth/google/callback`;
    const authUrl = 'https://accounts.google.com/o/oauth2/v2/auth'
      + `?client_id=${encodeURIComponent(env.GOOGLE_CLIENT_ID)}`
      + `&redirect_uri=${encodeURIComponent(redirectUri)}`
      + `&state=${encodeURIComponent(state)}`
      + '&response_type=code&scope=openid%20email%20profile&prompt=select_account';
    const secure = urlObj.protocol === 'https:' ? '; Secure' : '';
    return new Response(null, {
      status: 302,
      headers: {
        location: authUrl,
        'set-cookie': `jpvn_oauth_state=${encodeURIComponent(state)}; Path=/api/auth/google/callback; HttpOnly; SameSite=Lax; Max-Age=600${secure}`,
      },
    });
  }

  if (action === 'google/callback' && request.method === 'GET') {
    const url = new URL(request.url);
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state') || '';
    const expectedState = readCookie(request, 'jpvn_oauth_state');
    const secure = url.protocol === 'https:' ? '; Secure' : '';
    const clearStateCookie = `jpvn_oauth_state=; Path=/api/auth/google/callback; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
    if (!state || !expectedState || !safeEqual(state, expectedState)) {
      return new Response(null, {
        status: 302,
        headers: { location: `${url.origin}/?authError=google_state`, 'set-cookie': clearStateCookie },
      });
    }
    if (!code || !env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
      return new Response(null, {
        status: 302,
        headers: { location: `${url.origin}/?authError=google_failed`, 'set-cookie': clearStateCookie },
      });
    }
    try {
      const redirectUri = `${url.origin}/api/auth/google/callback`;
      const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        signal: AbortSignal.timeout(12000),
        body: new URLSearchParams({
          code,
          client_id: env.GOOGLE_CLIENT_ID,
          client_secret: env.GOOGLE_CLIENT_SECRET,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code',
        }),
      });
      if (!tokenRes.ok) {
        return new Response(null, {
          status: 302,
          headers: { location: `${url.origin}/?authError=google_token`, 'set-cookie': clearStateCookie },
        });
      }
      const tokData = await tokenRes.json();
      if (!tokData?.access_token) {
        return new Response(null, {
          status: 302,
          headers: { location: `${url.origin}/?authError=google_token`, 'set-cookie': clearStateCookie },
        });
      }
      const userRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
        headers: { authorization: `Bearer ${tokData.access_token}` },
        signal: AbortSignal.timeout(12000),
      });
      if (!userRes.ok) {
        return new Response(null, {
          status: 302,
          headers: { location: `${url.origin}/?authError=google_userinfo`, 'set-cookie': clearStateCookie },
        });
      }
      const gUser = await userRes.json();
      if (gUser.verified_email !== true) {
        return new Response(null, {
          status: 302,
          headers: { location: `${url.origin}/?authError=google_unverified`, 'set-cookie': clearStateCookie },
        });
      }
      const { status, data } = await callStore(env, 'oauth-upsert', { email: gUser.email, name: gUser.name });
      if (status !== 200) {
        return new Response(null, {
          status: 302,
          headers: { location: `${url.origin}/?authError=google_upsert`, 'set-cookie': clearStateCookie },
        });
      }
      const headers = new Headers({ location: `${url.origin}/` });
      headers.append('set-cookie', sessionCookie(data.token, request));
      headers.append('set-cookie', clearStateCookie);
      return new Response(null, { status: 302, headers });
    } catch (_) {
      return new Response(null, {
        status: 302,
        headers: { location: `${url.origin}/?authError=google_error`, 'set-cookie': clearStateCookie },
      });
    }
  }

  if (action === 'plan' && request.method === 'POST') {
    // Chặn tự nâng cấp gói khi đã bật cổng thanh toán thật (BILLING_WEBHOOK_SECRET)
    if (env.BILLING_WEBHOOK_SECRET) {
      return jsonResponse({ error: 'Vui lòng hoàn tất thanh toán qua VietQR để nâng cấp gói.' }, 403);
    }
    const body = await request.json().catch(() => ({}));
    const { status, data } = await callStore(env, 'plan', { token, plan: body.plan });
    if (status !== 200) return jsonResponse({ error: data.error || 'Không thể nâng cấp gói.' }, status);
    return jsonResponse({ user: attachAdminFlag(data.user, env) });
  }

  return jsonResponse({ error: 'Not found' }, 404);
}
