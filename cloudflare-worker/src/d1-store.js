// Cloudflare D1 Storage Adapter cho Tài khoản, Phiên, Lịch sử họp, Glossary và Thanh toán VietQR
// Dùng prepared statements tham số hóa 100%, tự động dự phòng sang Durable Object nếu env.DB chưa được gắn.
import {
  PLAN_LIMITS, PLAN_PRICES_VND, SESSION_TTL_SECONDS, BLOCKED_CONTENT,
  normalizePlan, normalizeLang, hashUserPassword, safeEqual, randomToken,
} from './utils.js';

async function ensureMemoryTable(db) {
  await db.prepare(
    `CREATE TABLE IF NOT EXISTS translation_memory (
       id TEXT PRIMARY KEY,
       email TEXT NOT NULL,
       source_lang TEXT NOT NULL,
       target_lang TEXT NOT NULL,
       tone TEXT NOT NULL DEFAULT 'polite',
       source_text TEXT NOT NULL,
       corrected_text TEXT NOT NULL,
       context_note TEXT NOT NULL DEFAULT '',
       updated_at INTEGER NOT NULL
     )`,
  ).run();
}

function normalizeMemoryTone(t) {
  const v = String(t || 'polite').trim().toLowerCase();
  if (v === 'keigo' || v === 'formal') return 'keigo';
  if (v === 'casual') return 'casual';
  return 'polite';
}

function mapMemoryRow(r) {
  return {
    id: r.id,
    sourceLang: r.source_lang,
    targetLang: r.target_lang,
    tone: r.tone || 'polite',
    sourceText: r.source_text,
    correctedText: r.corrected_text,
    contextNote: r.context_note || '',
    updatedAt: Number(r.updated_at) || 0,
  };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function effectivePlan(u, now = Date.now()) {
  if (!u) return 'free';
  const base = normalizePlan(u.plan);
  if (base !== 'free' && u.planExpiresAt && Number(u.planExpiresAt) < now) return 'free';
  return base;
}

function toUserObj(row) {
  if (!row) return null;
  return {
    email: row.email,
    name: row.name,
    plan: row.plan,
    provider: row.provider || 'local',
    passHash: row.pass_hash || '',
    passSalt: row.pass_salt || '',
    passIter: row.pass_iter || 100000,
    createdAt: Number(row.created_at) || Date.now(),
    planUpdatedAt: row.plan_updated_at ? Number(row.plan_updated_at) : null,
    planExpiresAt: row.plan_expires_at ? Number(row.plan_expires_at) : null,
  };
}

function publicUser(u) {
  if (!u) return null;
  const plan = effectivePlan(u);
  return {
    email: u.email,
    name: u.name,
    plan,
    maxMinutes: PLAN_LIMITS[plan],
    planExpiresAt: plan !== 'free' ? (u.planExpiresAt || null) : null,
    createdAt: u.createdAt,
  };
}

async function createSession(db, email) {
  const token = randomToken(32);
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_SECONDS * 1000;
  // Dọn phiên hết hạn (có chỉ mục idx_sessions_expires) để bảng sessions không phình lâu dài
  await db.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now).run().catch(() => {});
  await db.prepare('INSERT INTO sessions (token, email, expires_at) VALUES (?, ?, ?)')
    .bind(token, email, expiresAt)
    .run();
  return token;
}

async function findUserByToken(db, token) {
  if (!token) return null;
  const sess = await db.prepare('SELECT token, email, expires_at FROM sessions WHERE token = ?')
    .bind(token)
    .first();
  if (!sess) return null;
  if (Number(sess.expires_at) < Date.now()) {
    await db.prepare('DELETE FROM sessions WHERE token = ?').bind(token).run();
    return null;
  }
  const row = await db.prepare('SELECT * FROM users WHERE email = ?').bind(sess.email).first();
  return toUserObj(row);
}

export async function d1AccountAction(db, action, body = {}) {
  if (action === 'register') {
    const email = String(body.email || '').trim().toLowerCase();
    const name = String(body.name || '').trim().slice(0, 40);
    const password = String(body.password || '');
    if (!EMAIL_RE.test(email)) return { status: 400, data: { error: 'Email không hợp lệ.' } };
    if (!name) return { status: 400, data: { error: 'Vui lòng nhập tên hiển thị.' } };
    if (password.length < 6) return { status: 400, data: { error: 'Mật khẩu cần tối thiểu 6 ký tự.' } };

    const exists = await db.prepare('SELECT email FROM users WHERE email = ?').bind(email).first();
    if (exists) return { status: 409, data: { error: 'Email này đã được đăng ký.' } };

    const hashed = await hashUserPassword(password);
    const now = Date.now();
    await db.prepare(
      'INSERT INTO users (email, name, plan, provider, pass_hash, pass_salt, pass_iter, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ).bind(email, name, 'free', 'local', hashed.hash, hashed.salt, hashed.iterations, now).run();

    const user = { email, name, plan: 'free', createdAt: now };
    const token = await createSession(db, email);
    return { status: 200, data: { user: publicUser(user), token } };
  }

  if (action === 'login') {
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const row = await db.prepare('SELECT * FROM users WHERE email = ?').bind(email).first();
    const user = toUserObj(row);
    const hashed = await hashUserPassword(password, user?.passSalt || '00'.repeat(16), user?.passIter || 100000);
    if (!user || !user.passHash || !safeEqual(hashed.hash, user.passHash)) {
      return { status: 401, data: { error: 'Email hoặc mật khẩu không đúng.' } };
    }
    const token = await createSession(db, email);
    return { status: 200, data: { user: publicUser(user), token } };
  }

  if (action === 'session') {
    const user = await findUserByToken(db, body.token);
    return user
      ? { status: 200, data: { user: publicUser(user) } }
      : { status: 401, data: { user: null } };
  }

  if (action === 'logout') {
    if (body.token) {
      await db.prepare('DELETE FROM sessions WHERE token = ?').bind(body.token).run();
    }
    return { status: 200, data: { ok: true } };
  }

  if (action === 'plan') {
    const user = await findUserByToken(db, body.token);
    if (!user) return { status: 401, data: { error: 'Vui lòng đăng nhập để nâng cấp gói.' } };
    const nextPlan = normalizePlan(body.plan);
    const now = Date.now();
    await db.prepare('UPDATE users SET plan = ?, plan_updated_at = ? WHERE email = ?')
      .bind(nextPlan, now, user.email)
      .run();
    user.plan = nextPlan;
    user.planUpdatedAt = now;
    return { status: 200, data: { user: publicUser(user) } };
  }

  if (action === 'oauth-upsert') {
    const email = String(body.email || '').trim().toLowerCase();
    const name = String(body.name || '').trim().slice(0, 40) || email.split('@')[0];
    if (!EMAIL_RE.test(email)) return { status: 400, data: { error: 'Email Google không hợp lệ.' } };
    const row = await db.prepare('SELECT * FROM users WHERE email = ?').bind(email).first();
    let user = toUserObj(row);
    if (!user) {
      const now = Date.now();
      await db.prepare(
        'INSERT INTO users (email, name, plan, provider, created_at) VALUES (?, ?, ?, ?, ?)',
      ).bind(email, name, 'free', 'google', now).run();
      user = { email, name, plan: 'free', provider: 'google', createdAt: now };
    }
    const token = await createSession(db, email);
    return { status: 200, data: { user: publicUser(user), token } };
  }

  if (action === 'history-add') {
    const user = await findUserByToken(db, body.token);
    if (!user) return { status: 401, data: { ok: false } };
    const item = body.item || {};
    if (!item.code) return { status: 400, data: { ok: false } };

    const existing = await db.prepare('SELECT * FROM meeting_history WHERE email = ? AND code = ?')
      .bind(user.email, item.code)
      .first();
    const incomingSummary = String(item.summaryVi || '').trim();
    const incomingMarkdown = String(item.markdown || '').trim();
    const incomingTitle = String(item.title || '').trim();

    const finalTitle = (incomingMarkdown || !existing?.markdown)
      ? (incomingTitle || existing?.title || `Phòng ${item.code}`)
      : (existing.title || incomingTitle || `Phòng ${item.code}`);
    const finalLang = String(item.language || existing?.language || 'Tiếng Việt');
    const finalDur = Math.max(Number(item.durationSeconds) || 0, Number(existing?.duration_seconds) || 0);
    const finalCount = Math.max(Number(item.transcriptCount) || 0, Number(existing?.transcript_count) || 0);
    const finalSummary = incomingSummary || existing?.summary_vi || '';
    const finalMd = incomingMarkdown || existing?.markdown || '';
    const now = Date.now();

    await db.prepare(
      `INSERT INTO meeting_history (email, code, title, language, duration_seconds, transcript_count, summary_vi, markdown, saved_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(email, code) DO UPDATE SET
         title = excluded.title,
         language = excluded.language,
         duration_seconds = excluded.duration_seconds,
         transcript_count = excluded.transcript_count,
         summary_vi = excluded.summary_vi,
         markdown = excluded.markdown,
         saved_at = excluded.saved_at`,
    ).bind(user.email, item.code, finalTitle, finalLang, finalDur, finalCount, finalSummary, finalMd, now).run();

    // Giữ tối đa 30 bản ghi gần nhất cho mỗi người dùng
    await db.prepare(
      `DELETE FROM meeting_history WHERE email = ? AND code NOT IN (
         SELECT code FROM meeting_history WHERE email = ? ORDER BY saved_at DESC LIMIT 30
       )`,
    ).bind(user.email, user.email).run();

    const cntRow = await db.prepare('SELECT COUNT(*) AS cnt FROM meeting_history WHERE email = ?').bind(user.email).first();
    return { status: 200, data: { ok: true, count: Number(cntRow?.cnt) || 1 } };
  }

  if (action === 'history-list') {
    const user = await findUserByToken(db, body.token);
    if (!user) return { status: 401, data: { error: 'Vui lòng đăng nhập để xem lịch sử.' } };
    const { results } = await db.prepare(
      'SELECT code, title, language, duration_seconds, transcript_count, summary_vi, markdown, saved_at FROM meeting_history WHERE email = ? ORDER BY saved_at DESC LIMIT 30',
    ).bind(user.email).all();
    const history = (results || []).map((r) => ({
      code: r.code,
      title: r.title,
      language: r.language,
      durationSeconds: Number(r.duration_seconds) || 0,
      transcriptCount: Number(r.transcript_count) || 0,
      summaryVi: r.summary_vi || '',
      markdown: r.markdown || '',
      savedAt: Number(r.saved_at) || 0,
    }));
    return { status: 200, data: { user: publicUser(user), history } };
  }

  if (action === 'glossary-list') {
    const user = await findUserByToken(db, body.token);
    if (!user) return { status: 401, data: { error: 'Vui lòng đăng nhập để dùng Thư viện Glossary.' } };
    const { results } = await db.prepare(
      'SELECT id, name, content, updated_at FROM glossaries WHERE email = ? ORDER BY updated_at DESC LIMIT 20',
    ).bind(user.email).all();
    const glossaries = (results || []).map((g) => ({
      id: g.id, name: g.name, content: g.content, updatedAt: Number(g.updated_at) || 0,
    }));
    return { status: 200, data: { glossaries } };
  }

  if (action === 'glossary-save') {
    const user = await findUserByToken(db, body.token);
    if (!user) return { status: 401, data: { error: 'Vui lòng đăng nhập để lưu Glossary.' } };
    const name = String(body.name || '').trim().slice(0, 60);
    const content = String(body.content || '').trim().slice(0, 8000);
    if (!name || !content) return { status: 400, data: { error: 'Vui lòng nhập tên bộ từ điển và danh sách thuật ngữ.' } };
    const id = String(body.id || '').trim() || randomToken(8);
    const now = Date.now();
    await db.prepare(
      `INSERT INTO glossaries (id, email, name, content, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET name = excluded.name, content = excluded.content, updated_at = excluded.updated_at
       WHERE glossaries.email = excluded.email`,
    ).bind(id, user.email, name, content, now).run();
    const { results } = await db.prepare(
      'SELECT id, name, content, updated_at FROM glossaries WHERE email = ? ORDER BY updated_at DESC LIMIT 20',
    ).bind(user.email).all();
    const glossaries = (results || []).map((g) => ({
      id: g.id, name: g.name, content: g.content, updatedAt: Number(g.updated_at) || 0,
    }));
    return { status: 200, data: { ok: true, glossaries } };
  }

  if (action === 'glossary-delete') {
    const user = await findUserByToken(db, body.token);
    if (!user) return { status: 401, data: { error: 'Vui lòng đăng nhập.' } };
    const id = String(body.id || '').trim();
    if (id) {
      await db.prepare('DELETE FROM glossaries WHERE id = ? AND email = ?').bind(id, user.email).run();
    }
    const { results } = await db.prepare(
      'SELECT id, name, content, updated_at FROM glossaries WHERE email = ? ORDER BY updated_at DESC LIMIT 20',
    ).bind(user.email).all();
    const glossaries = (results || []).map((g) => ({
      id: g.id, name: g.name, content: g.content, updatedAt: Number(g.updated_at) || 0,
    }));
    return { status: 200, data: { ok: true, glossaries } };
  }

  if (action === 'memory-list') {
    const user = await findUserByToken(db, body.token);
    if (!user) return { status: 401, data: { error: 'Vui lòng đăng nhập để dùng Bộ nhớ dịch.' } };
    await ensureMemoryTable(db);
    const { results } = await db.prepare(
      'SELECT id, source_lang, target_lang, tone, source_text, corrected_text, context_note, updated_at FROM translation_memory WHERE email = ? ORDER BY updated_at DESC LIMIT 100',
    ).bind(user.email).all();
    return { status: 200, data: { items: (results || []).map(mapMemoryRow) } };
  }

  if (action === 'memory-save') {
    const user = await findUserByToken(db, body.token);
    if (!user) return { status: 401, data: { error: 'Vui lòng đăng nhập để lưu Bộ nhớ dịch.' } };
    await ensureMemoryTable(db);
    const rawItems = Array.isArray(body.items) ? body.items.slice(0, 50) : [body];
    const now = Date.now();
    let savedCount = 0;
    for (const entry of rawItems) {
      if (!entry || typeof entry !== 'object') continue;
      const src = normalizeLang(entry.sourceLang || 'vi');
      const dst = normalizeLang(entry.targetLang || (src === 'ja' ? 'vi' : 'ja'));
      const tone = normalizeMemoryTone(entry.tone);
      const sourceText = String(entry.sourceText || '').trim().slice(0, 500);
      const correctedText = String(entry.correctedText || '').trim().slice(0, 800);
      const contextNote = String(entry.contextNote || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 200);
      if (!sourceText || !correctedText) continue;
      if (BLOCKED_CONTENT.test(sourceText) || BLOCKED_CONTENT.test(correctedText)) {
        return { status: 400, data: { error: 'Nội dung huấn luyện chứa từ ngữ không hợp lệ.' } };
      }
      const id = String(entry.id || '').trim() || randomToken(8);
      await db.prepare(
        `INSERT INTO translation_memory (id, email, source_lang, target_lang, tone, source_text, corrected_text, context_note, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           source_lang = excluded.source_lang,
           target_lang = excluded.target_lang,
           tone = excluded.tone,
           source_text = excluded.source_text,
           corrected_text = excluded.corrected_text,
           context_note = excluded.context_note,
           updated_at = excluded.updated_at
         WHERE translation_memory.email = excluded.email`,
      ).bind(id, user.email, src, dst, tone, sourceText, correctedText, contextNote, now + savedCount).run();
      savedCount++;
    }
    if (savedCount === 0) {
      return { status: 400, data: { error: 'Vui lòng nhập đầy đủ câu gốc và bản dịch đúng ý.' } };
    }
    await db.prepare(
      `DELETE FROM translation_memory WHERE email = ? AND id NOT IN (
         SELECT id FROM translation_memory WHERE email = ? ORDER BY updated_at DESC LIMIT 100
       )`,
    ).bind(user.email, user.email).run();
    const { results } = await db.prepare(
      'SELECT id, source_lang, target_lang, tone, source_text, corrected_text, context_note, updated_at FROM translation_memory WHERE email = ? ORDER BY updated_at DESC LIMIT 100',
    ).bind(user.email).all();
    return { status: 200, data: { ok: true, savedCount, items: (results || []).map(mapMemoryRow) } };
  }

  if (action === 'memory-delete') {
    const user = await findUserByToken(db, body.token);
    if (!user) return { status: 401, data: { error: 'Vui lòng đăng nhập.' } };
    await ensureMemoryTable(db);
    const id = String(body.id || '').trim();
    if (id) {
      await db.prepare('DELETE FROM translation_memory WHERE id = ? AND email = ?').bind(id, user.email).run();
    }
    const { results } = await db.prepare(
      'SELECT id, source_lang, target_lang, tone, source_text, corrected_text, context_note, updated_at FROM translation_memory WHERE email = ? ORDER BY updated_at DESC LIMIT 100',
    ).bind(user.email).all();
    return { status: 200, data: { ok: true, items: (results || []).map(mapMemoryRow) } };
  }

  if (action === 'stats') {
    const { results } = await db.prepare('SELECT plan, plan_expires_at FROM users').all();
    const now = Date.now();
    let freeUsers = 0;
    let paidUsers = 0;
    for (const r of (results || [])) {
      const p = effectivePlan({ plan: r.plan, planExpiresAt: r.plan_expires_at }, now);
      if (p === 'pro' || p === 'business') paidUsers++;
      else freeUsers++;
    }
    return { status: 200, data: { totalUsers: (results || []).length, freeUsers, paidUsers } };
  }

  return { status: 404, data: { error: 'Not found' } };
}

export async function d1BillingAction(db, action, body = {}) {
  if (action === 'create') {
    const email = String(body.email || '').trim().toLowerCase();
    const plan = normalizePlan(body.plan);
    const amount = PLAN_PRICES_VND[plan] || 0;
    if (!email || amount <= 0) {
      return { status: 400, data: { error: 'Vui lòng chọn gói Pro hoặc Business sau khi đăng nhập.' } };
    }
    const orderId = 'JPVN' + randomToken(4).toUpperCase();
    const bank = body.bank || 'MB';
    const account = body.account || '0000123456789';
    const accountName = body.accountName || 'NGUYEN VIET NAM';
    const transferNote = `${orderId} ${plan.toUpperCase()}`;
    const qrUrl = `https://img.vietqr.io/image/${encodeURIComponent(bank)}-${encodeURIComponent(account)}-compact2.png?amount=${amount}&addInfo=${encodeURIComponent(transferNote)}&accountName=${encodeURIComponent(accountName)}`;
    const now = Date.now();
    await db.prepare(
      'INSERT INTO billing_orders (order_id, email, plan, amount, transfer_note, qr_url, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ).bind(orderId, email, plan, amount, transferNote, qrUrl, 'pending', now).run();
    const order = { orderId, email, plan, amount, transferNote, qrUrl, status: 'pending', createdAt: now };
    return { status: 200, data: { ok: true, order } };
  }

  if (action === 'complete') {
    const orderId = String(body.orderId || '').trim().toUpperCase();
    const row = await db.prepare('SELECT * FROM billing_orders WHERE order_id = ?').bind(orderId).first();
    if (!row) return { status: 404, data: { error: 'Không tìm thấy đơn hàng.' } };
    const order = {
      orderId: row.order_id, email: row.email, plan: row.plan, amount: Number(row.amount),
      transferNote: row.transfer_note, qrUrl: row.qr_url, status: row.status,
      createdAt: Number(row.created_at), paidAt: row.paid_at ? Number(row.paid_at) : null,
    };
    if (body.expectedEmail && order.email.toLowerCase() !== String(body.expectedEmail).toLowerCase()) {
      return { status: 403, data: { error: 'Bạn không có quyền xác nhận đơn hàng này.' } };
    }
    if (order.status === 'paid') {
      return { status: 200, data: { ok: true, alreadyPaid: true, order, plan: order.plan } };
    }
    if (body.verifyAmount) {
      const paidAmount = Number(body.paidAmount);
      if (!Number.isFinite(paidAmount) || paidAmount < order.amount) {
        return { status: 400, data: { error: 'Số tiền chuyển khoản chưa đủ để kích hoạt gói.' } };
      }
    }
    const now = Date.now();
    await db.prepare('UPDATE billing_orders SET status = ?, paid_at = ? WHERE order_id = ?')
      .bind('paid', now, orderId).run();
    order.status = 'paid';
    order.paidAt = now;

    const uRow = await db.prepare('SELECT plan_expires_at FROM users WHERE email = ?').bind(order.email).first();
    if (uRow) {
      const baseExpiry = Math.max(now, Number(uRow.plan_expires_at) || 0);
      const nextExpiry = baseExpiry + 30 * 24 * 60 * 60 * 1000;
      await db.prepare('UPDATE users SET plan = ?, plan_updated_at = ?, plan_expires_at = ? WHERE email = ?')
        .bind(order.plan, now, nextExpiry, order.email).run();
    }
    return { status: 200, data: { ok: true, order, plan: order.plan } };
  }

  if (action === 'status') {
    const orderId = String(body.orderId || '').trim().toUpperCase();
    const row = await db.prepare('SELECT * FROM billing_orders WHERE order_id = ?').bind(orderId).first();
    if (!row) return { status: 404, data: { error: 'Không tìm thấy đơn hàng.' } };
    if (body.expectedEmail && String(row.email || '').toLowerCase() !== String(body.expectedEmail).toLowerCase()) {
      return { status: 403, data: { error: 'Bạn không có quyền xem đơn hàng này.' } };
    }
    return {
      status: 200,
      data: {
        ok: true,
        orderId: row.order_id,
        status: row.status,
        plan: row.plan,
        amount: Number(row.amount),
        paidAt: row.paid_at ? Number(row.paid_at) : null,
      },
    };
  }

  return { status: 404, data: { error: 'Not found' } };
}
