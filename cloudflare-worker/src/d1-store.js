// Cloudflare D1 Storage Adapter cho Tài khoản, Phiên, Lịch sử họp, Glossary, Bộ nhớ dịch và Thanh toán VietQR
// Dùng prepared statements tham số hóa 100%, tự động dự phòng sang Durable Object nếu env.DB chưa được gắn.
import {
  SESSION_TTL_SECONDS, normalizePlan, hashUserPassword, safeEqual, randomToken,
} from './utils.js';
import {
  isValidEmail, effectivePlanForUser, publicUser, validateRegistration,
  mergeHistoryItem, validateGlossaryPayload, parseMemoryBatch,
  buildBillingOrder, validateOrderCompletion, computeNextPlanExpiry, toBillingStatusDto,
} from './account-domain.js';

const INITIALIZED_MEMORY_DBS = new WeakSet();

async function ensureMemoryTable(db) {
  if (INITIALIZED_MEMORY_DBS.has(db)) return;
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
  await db.prepare(
    'CREATE INDEX IF NOT EXISTS idx_memory_email_updated ON translation_memory(email, updated_at DESC)',
  ).run().catch(() => {});
  INITIALIZED_MEMORY_DBS.add(db);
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

async function listUserGlossaries(db, email) {
  const { results } = await db.prepare(
    'SELECT id, name, content, updated_at FROM glossaries WHERE email = ? ORDER BY updated_at DESC LIMIT 20',
  ).bind(email).all();
  return (results || []).map((g) => ({
    id: g.id, name: g.name, content: g.content, updatedAt: Number(g.updated_at) || 0,
  }));
}

async function listUserMemory(db, email) {
  await ensureMemoryTable(db);
  const { results } = await db.prepare(
    'SELECT id, source_lang, target_lang, tone, source_text, corrected_text, context_note, updated_at FROM translation_memory WHERE email = ? ORDER BY updated_at DESC LIMIT 100',
  ).bind(email).all();
  return (results || []).map(mapMemoryRow);
}

async function runStatements(db, stmts) {
  if (!stmts.length) return;
  if (typeof db.batch === 'function') {
    await db.batch(stmts);
    return;
  }
  for (const s of stmts) await s.run();
}

async function createSession(db, email) {
  const token = randomToken(32);
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_SECONDS * 1000;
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
    const v = validateRegistration(body);
    if (!v.ok) return { status: v.status, data: { error: v.error } };
    const exists = await db.prepare('SELECT email FROM users WHERE email = ?').bind(v.email).first();
    if (exists) return { status: 409, data: { error: 'Email này đã được đăng ký.' } };

    const hashed = await hashUserPassword(v.password);
    const now = Date.now();
    try {
      await db.prepare(
        'INSERT INTO users (email, name, plan, provider, pass_hash, pass_salt, pass_iter, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      ).bind(v.email, v.name, 'free', 'local', hashed.hash, hashed.salt, hashed.iterations, now).run();
    } catch (err) {
      if (/unique|constraint/i.test(String(err?.message || ''))) {
        return { status: 409, data: { error: 'Email này đã được đăng ký.' } };
      }
      throw err;
    }

    const user = { email: v.email, name: v.name, plan: 'free', createdAt: now };
    const token = await createSession(db, v.email);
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
    if (!isValidEmail(email)) return { status: 400, data: { error: 'Email Google không hợp lệ.' } };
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
    const merged = mergeHistoryItem(item, existing, Date.now());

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
    ).bind(
      user.email, merged.code, merged.title, merged.language,
      merged.durationSeconds, merged.transcriptCount, merged.summaryVi, merged.markdown, merged.savedAt,
    ).run();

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
    return { status: 200, data: { glossaries: await listUserGlossaries(db, user.email) } };
  }

  if (action === 'glossary-save') {
    const user = await findUserByToken(db, body.token);
    if (!user) return { status: 401, data: { error: 'Vui lòng đăng nhập để lưu Glossary.' } };
    const v = validateGlossaryPayload(body);
    if (!v.ok) return { status: v.status, data: { error: v.error } };
    const ownerRow = await db.prepare('SELECT email FROM glossaries WHERE id = ?').bind(v.id).first();
    const targetId = (ownerRow && ownerRow.email !== user.email) ? randomToken(8) : v.id;
    await db.prepare(
      `INSERT INTO glossaries (id, email, name, content, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET name = excluded.name, content = excluded.content, updated_at = excluded.updated_at
       WHERE glossaries.email = excluded.email`,
    ).bind(targetId, user.email, v.name, v.content, Date.now()).run();
    await db.prepare(
      `DELETE FROM glossaries WHERE email = ? AND id NOT IN (
         SELECT id FROM glossaries WHERE email = ? ORDER BY updated_at DESC LIMIT 20
       )`,
    ).bind(user.email, user.email).run();
    return { status: 200, data: { ok: true, glossaries: await listUserGlossaries(db, user.email) } };
  }

  if (action === 'glossary-delete') {
    const user = await findUserByToken(db, body.token);
    if (!user) return { status: 401, data: { error: 'Vui lòng đăng nhập.' } };
    const id = String(body.id || '').trim();
    if (id) {
      await db.prepare('DELETE FROM glossaries WHERE id = ? AND email = ?').bind(id, user.email).run();
    }
    return { status: 200, data: { ok: true, glossaries: await listUserGlossaries(db, user.email) } };
  }

  if (action === 'memory-list') {
    const user = await findUserByToken(db, body.token);
    if (!user) return { status: 401, data: { error: 'Vui lòng đăng nhập để dùng Bộ nhớ dịch.' } };
    return { status: 200, data: { items: await listUserMemory(db, user.email) } };
  }

  if (action === 'memory-save') {
    const user = await findUserByToken(db, body.token);
    if (!user) return { status: 401, data: { error: 'Vui lòng đăng nhập để lưu Bộ nhớ dịch.' } };
    const parsed = parseMemoryBatch(body, Date.now());
    if (!parsed.ok) return { status: parsed.status, data: { error: parsed.error } };
    await ensureMemoryTable(db);
    const resolvedEntries = [];
    for (const e of parsed.entries) {
      const ownerRow = await db.prepare('SELECT email FROM translation_memory WHERE id = ?').bind(e.id).first();
      const safeId = (ownerRow && ownerRow.email !== user.email) ? randomToken(8) : e.id;
      resolvedEntries.push({ ...e, id: safeId });
    }
    const stmts = resolvedEntries.map((e) => db.prepare(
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
    ).bind(e.id, user.email, e.sourceLang, e.targetLang, e.tone, e.sourceText, e.correctedText, e.contextNote, e.updatedAt));
    stmts.push(
      db.prepare(
        `DELETE FROM translation_memory WHERE email = ? AND id NOT IN (
           SELECT id FROM translation_memory WHERE email = ? ORDER BY updated_at DESC LIMIT 100
         )`,
      ).bind(user.email, user.email),
    );
    await runStatements(db, stmts);
    return { status: 200, data: { ok: true, savedCount: parsed.entries.length, items: await listUserMemory(db, user.email) } };
  }

  if (action === 'memory-delete') {
    const user = await findUserByToken(db, body.token);
    if (!user) return { status: 401, data: { error: 'Vui lòng đăng nhập.' } };
    await ensureMemoryTable(db);
    const id = String(body.id || '').trim();
    if (id) {
      await db.prepare('DELETE FROM translation_memory WHERE id = ? AND email = ?').bind(id, user.email).run();
    }
    return { status: 200, data: { ok: true, items: await listUserMemory(db, user.email) } };
  }

  if (action === 'stats') {
    const { results } = await db.prepare('SELECT plan, plan_expires_at FROM users').all();
    const now = Date.now();
    let freeUsers = 0;
    let paidUsers = 0;
    for (const r of (results || [])) {
      const p = effectivePlanForUser({ plan: r.plan, planExpiresAt: r.plan_expires_at }, now);
      if (p === 'pro' || p === 'business') paidUsers++;
      else freeUsers++;
    }
    return { status: 200, data: { totalUsers: (results || []).length, freeUsers, paidUsers } };
  }

  return { status: 404, data: { error: 'Not found' } };
}

export async function d1BillingAction(db, action, body = {}) {
  if (action === 'create') {
    const created = buildBillingOrder(body, Date.now());
    if (!created.ok) return { status: created.status, data: { error: created.error } };
    const o = created.order;
    await db.prepare(
      'INSERT INTO billing_orders (order_id, email, plan, amount, transfer_note, qr_url, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ).bind(o.orderId, o.email, o.plan, o.amount, o.transferNote, o.qrUrl, o.status, o.createdAt).run();
    return { status: 200, data: { ok: true, order: o } };
  }

  if (action === 'complete') {
    const orderId = String(body.orderId || '').trim().toUpperCase();
    const row = await db.prepare('SELECT * FROM billing_orders WHERE order_id = ?').bind(orderId).first();
    const order = row ? {
      orderId: row.order_id, email: row.email, plan: row.plan, amount: Number(row.amount),
      transferNote: row.transfer_note, qrUrl: row.qr_url, status: row.status,
      createdAt: Number(row.created_at), paidAt: row.paid_at ? Number(row.paid_at) : null,
    } : null;
    const check = validateOrderCompletion(order, body);
    if (!check.ok) return { status: check.status, data: { error: check.error } };
    if (check.alreadyPaid) {
      return { status: 200, data: { ok: true, alreadyPaid: true, order, plan: order.plan } };
    }
    const now = Date.now();
    await db.prepare('UPDATE billing_orders SET status = ?, paid_at = ? WHERE order_id = ?')
      .bind('paid', now, orderId).run();
    order.status = 'paid';
    order.paidAt = now;

    const uRow = await db.prepare('SELECT plan_expires_at FROM users WHERE email = ?').bind(order.email).first();
    if (uRow) {
      const nextExpiry = computeNextPlanExpiry(uRow.plan_expires_at, now);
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
      data: toBillingStatusDto({
        orderId: row.order_id,
        status: row.status,
        plan: row.plan,
        amount: row.amount,
        paidAt: row.paid_at,
      }),
    };
  }

  return { status: 404, data: { error: 'Not found' } };
}
