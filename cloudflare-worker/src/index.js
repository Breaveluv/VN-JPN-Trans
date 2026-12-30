// JP-VN Translate · Cloudflare Worker Router (đã tách module gọn gàng)
// Export RoomHub Durable Object và định tuyến toàn bộ API + Assets

import {
  RATE_LIMITS, INPUT_LIMITS, BLOCKED_CONTENT, SESSION_COOKIE,
  normalizeCode, isValidRoomCode, normalizeLang, normalizeTone, detectLang, oppositeLang,
  jsonResponse, parseGlossary, clientIp, readCookie, safeEqual, validateAiText, readJsonBody,
} from './utils.js';
import {
  translateSegmentWithGlossary, converseWithAi, synthesizeSpeech, exportMemoryToFineTuneJsonl,
} from './ai.js';
import { handleAuthRoutes, getSessionUser, callAccountStore } from './accounts.js';
import { handleBillingRoutes } from './billing.js';
import { handleRoomRoutes } from './room-routes.js';
import { RoomHub } from './room-hub.js';

export { RoomHub };

async function checkRate(request, env, bucket) {
  if (!env?.ROOM_HUB) return null;
  const limit = RATE_LIMITS[bucket] || 30;
  try {
    const ip = clientIp(request);
    const limiter = env.ROOM_HUB.get(env.ROOM_HUB.idFromName(`__RATE__${ip}`));
    const res = await limiter.fetch('https://room/rate', {
      method: 'POST',
      body: JSON.stringify({ bucket, limit }),
    });
    const data = await res.json();
    if (!data.allowed) {
      return jsonResponse(
        { error: `Bạn thao tác quá nhanh. Vui lòng thử lại sau ${data.retryAfter || 30} giây.` },
        429,
        { 'retry-after': String(data.retryAfter || 30) },
      );
    }
  } catch (err) {
    console.warn('checkRate error:', err?.message || err);
  }
  return null;
}

async function checkDailyQuota(request, env, action, guestLimit, userLimit, onDenied = null) {
  if (!env?.ROOM_HUB) return null;
  const user = await getSessionUser(request, env);
  const quotaId = user ? `user:${user.email}` : `ip:${clientIp(request)}`;
  const limit = user ? userLimit : guestLimit;
  try {
    const qStub = env.ROOM_HUB.get(env.ROOM_HUB.idFromName(`__QUOTA__${quotaId}`));
    const qRes = await qStub.fetch('https://room/daily-quota', {
      method: 'POST',
      body: JSON.stringify({ action, limit }),
    });
    const qData = await qRes.json();
    if (!qData.allowed) {
      if (typeof onDenied === 'function') return onDenied({ limit, user, quota: qData });
      return jsonResponse(
        { error: `Bạn đã đạt hạn mức ${limit} lượt/ngày cho tính năng này (theo ${user ? 'tài khoản' : 'IP'}). Hãy đăng nhập hoặc quay lại vào ngày mai.` },
        429,
      );
    }
  } catch (err) {
    console.warn('checkDailyQuota error:', err?.message || err);
  }
  return null;
}

function withSecurityHeaders(response) {
  if (!response || response.status === 101 || response.webSocket) return response;
  const headers = new Headers(response.headers);
  if (!headers.has('x-content-type-options')) headers.set('x-content-type-options', 'nosniff');
  if (!headers.has('referrer-policy')) headers.set('referrer-policy', 'strict-origin-when-cross-origin');
  if (!headers.has('x-frame-options')) headers.set('x-frame-options', 'SAMEORIGIN');
  if (!headers.has('permissions-policy')) headers.set('permissions-policy', 'camera=(self), microphone=(self), display-capture=(self)');
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function sanitizeGuestMemoryList(extraList) {
  if (!Array.isArray(extraList) || !extraList.length) return [];
  const out = [];
  for (const raw of extraList.slice(0, 10)) {
    if (!raw || typeof raw !== 'object') continue;
    const rawSrc = String(raw.sourceLang || raw.source_lang || '').trim();
    const rawDst = String(raw.targetLang || raw.target_lang || '').trim();
    if (!rawSrc || !rawDst) continue;
    const sourceLang = normalizeLang(rawSrc);
    const targetLang = normalizeLang(rawDst);
    if (sourceLang === targetLang) continue;
    const sourceText = String(raw.sourceText || raw.source_text || '').trim().slice(0, 180);
    const correctedText = String(raw.correctedText || raw.corrected_text || '').trim().slice(0, 240);
    const contextNote = String(raw.contextNote || raw.context_note || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 80);
    if (!sourceText || !correctedText) continue;
    if (BLOCKED_CONTENT.test(sourceText) || BLOCKED_CONTENT.test(correctedText) || (contextNote && BLOCKED_CONTENT.test(contextNote))) {
      continue;
    }
    out.push({
      sourceLang,
      targetLang,
      tone: normalizeTone(raw.tone || 'polite'),
      sourceText,
      correctedText,
      contextNote,
    });
  }
  return out;
}

async function loadUserMemoryExamples(request, env, extraList = []) {
  const token = readCookie(request, SESSION_COOKIE);
  if (token) {
    try {
      const res = await callAccountStore(env, 'memory-list', { token });
      if (res.status === 200 && Array.isArray(res.data?.items)) {
        return { items: res.data.items, fromServer: true };
      }
    } catch (_) {}
  }
  return { items: sanitizeGuestMemoryList(extraList), fromServer: false };
}

async function mapWithConcurrency(items, limit, workerFn) {
  const results = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await workerFn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return results;
}

export default {
  async fetch(request, env) {
    const res = await handleRequest(request, env);
    return withSecurityHeaders(res);
  },
};

async function handleRequest(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;

  // Chặn sớm các request JSON quá lớn (> 100KB) trên toàn bộ API
  if (request.method === 'POST' && path.startsWith('/api/')) {
    const ct = (request.headers.get('content-type') || '').toLowerCase();
    const cl = Number(request.headers.get('content-length') || 0);
    if (!ct.includes('multipart/form-data') && cl > INPUT_LIMITS.MAX_JSON_BYTES) {
      return jsonResponse({ error: 'Dữ liệu gửi lên quá lớn (tối đa 100KB).' }, 413);
    }
  }

  // 0. Không gian cá nhân (/api/me/*) — có rate limit, kiểm tra method 405 & readJsonBody an toàn
  if (path.startsWith('/api/me/')) {
    const limited = await checkRate(request, env, 'me');
    if (limited) return limited;
    const token = readCookie(request, SESSION_COOKIE);

    if (path === '/api/me/history') {
      if (request.method !== 'GET') return jsonResponse({ error: 'Phương thức không được hỗ trợ.' }, 405, { allow: 'GET' });
      if (!token) return jsonResponse({ error: 'Vui lòng đăng nhập để xem lịch sử.' }, 401);
      const res = await callAccountStore(env, 'history-list', { token });
      return jsonResponse(res.data, res.status);
    }

    if (path === '/api/me/glossaries') {
      if (!['GET', 'POST', 'DELETE'].includes(request.method)) {
        return jsonResponse({ error: 'Phương thức không được hỗ trợ.' }, 405, { allow: 'GET, POST, DELETE' });
      }
      if (!token) return jsonResponse({ error: 'Vui lòng đăng nhập để quản lý Glossary.' }, 401);
      if (request.method === 'GET') {
        const res = await callAccountStore(env, 'glossary-list', { token });
        return jsonResponse(res.data, res.status);
      }
      const parsedBody = await readJsonBody(request);
      if (!parsedBody.ok) return jsonResponse({ error: parsedBody.error }, parsedBody.status);
      const body = parsedBody.data;
      if (request.method === 'POST') {
        const res = await callAccountStore(env, 'glossary-save', { ...body, token });
        return jsonResponse(res.data, res.status);
      }
      const res = await callAccountStore(env, 'glossary-delete', { id: body.id || url.searchParams.get('id'), token });
      return jsonResponse(res.data, res.status);
    }

    if (path === '/api/me/memory') {
      if (!['GET', 'POST', 'DELETE'].includes(request.method)) {
        return jsonResponse({ error: 'Phương thức không được hỗ trợ.' }, 405, { allow: 'GET, POST, DELETE' });
      }
      if (!token) return jsonResponse({ error: 'Vui lòng đăng nhập để dùng Bộ nhớ dịch.' }, 401);
      if (request.method === 'GET') {
        const res = await callAccountStore(env, 'memory-list', { token });
        return jsonResponse(res.data, res.status);
      }
      const parsedBody = await readJsonBody(request);
      if (!parsedBody.ok) return jsonResponse({ error: parsedBody.error }, parsedBody.status);
      const body = parsedBody.data;
      if (request.method === 'POST') {
        const res = await callAccountStore(env, 'memory-save', { ...body, token });
        return jsonResponse(res.data, res.status);
      }
      const res = await callAccountStore(env, 'memory-delete', { id: body.id || url.searchParams.get('id'), token });
      return jsonResponse(res.data, res.status);
    }

    if (path === '/api/me/memory/export') {
      if (request.method !== 'GET') return jsonResponse({ error: 'Phương thức không được hỗ trợ.' }, 405, { allow: 'GET' });
      if (!token) return jsonResponse({ error: 'Vui lòng đăng nhập để xuất dữ liệu huấn luyện.' }, 401);
      const res = await callAccountStore(env, 'memory-list', { token });
      if (res.status !== 200) return jsonResponse(res.data, res.status);
      const jsonl = exportMemoryToFineTuneJsonl(res.data?.items || []);
      return new Response(jsonl, {
        status: 200,
        headers: {
          'content-type': 'application/x-ndjson; charset=utf-8',
          'content-disposition': 'attachment; filename="jpvn-training-dataset.jsonl"',
          'cache-control': 'private, no-store',
        },
      });
    }
  }

  if (path.startsWith('/api/billing/')) {
    const billRes = await handleBillingRoutes(request, env, path, getSessionUser);
    if (billRes) return billRes;
  }

  // 0b. Admin Realtime Overview & Force-Close Room (hỗ trợ ADMIN_KEY hoặc tài khoản trong ADMIN_EMAILS)
  async function checkAdminAuth() {
    const user = await getSessionUser(request, env);
    if (user && user.isAdmin) return { ok: true, via: 'account', user };
    const expectedKey = env.ADMIN_KEY || '';
    const providedKey = request.headers.get('x-admin-key') || '';
    if (expectedKey && providedKey && safeEqual(providedKey, expectedKey)) {
      return { ok: true, via: 'key' };
    }
    if (!expectedKey && !env.ADMIN_EMAILS) {
      return { ok: false, status: 503, error: 'Trang quản trị đang khóa: chưa cấu hình ADMIN_KEY hoặc ADMIN_EMAILS trong Cloudflare Secrets.' };
    }
    return { ok: false, status: 401, error: 'Cần tài khoản Admin hoặc mã quản trị ADMIN_KEY hợp lệ.' };
  }

  if (path === '/api/admin/overview' && request.method === 'GET') {
    const limited = await checkRate(request, env, 'admin');
    if (limited) return limited;
    const auth = await checkAdminAuth();
    if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status);
    const lobby = env.ROOM_HUB.get(env.ROOM_HUB.idFromName('__LOBBY__'));
    const lobbyData = await (await lobby.fetch('https://room/lobby-list')).json().catch(() => ({ rooms: [] }));
    const statsRes = await callAccountStore(env, 'stats', {}).catch(() => ({ data: { totalUsers: 0, freeUsers: 0, paidUsers: 0 } }));
    const userStats = statsRes.data || { totalUsers: 0, freeUsers: 0, paidUsers: 0 };
    const rooms = Array.isArray(lobbyData.rooms) ? lobbyData.rooms : [];
    const totalOnline = rooms.reduce((acc, r) => acc + (Number(r.participants) || 0), 0);
    return jsonResponse({
      timestamp: Date.now(),
      activeRooms: rooms.length,
      totalOnline,
      userStats,
      rooms,
    });
  }

  const adminCloseMatch = path.match(/^\/api\/admin\/rooms\/([^/]+)\/close$/);
  if (adminCloseMatch && request.method === 'POST') {
    const limited = await checkRate(request, env, 'admin');
    if (limited) return limited;
    const auth = await checkAdminAuth();
    if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status);
    let decodedCode = '';
    try { decodedCode = decodeURIComponent(adminCloseMatch[1]); } catch (_) {
      return jsonResponse({ error: 'Mã phòng không hợp lệ.' }, 400);
    }
    const code = normalizeCode(decodedCode);
    if (!isValidRoomCode(code)) return jsonResponse({ error: 'Mã phòng không hợp lệ.' }, 400);
    const stub = env.ROOM_HUB.get(env.ROOM_HUB.idFromName(code));
    await stub.fetch('https://room/admin-close', { method: 'POST' });
    const lobby = env.ROOM_HUB.get(env.ROOM_HUB.idFromName('__LOBBY__'));
    await lobby.fetch('https://room/lobby-remove', { method: 'POST', body: JSON.stringify({ code }) });
    return jsonResponse({ ok: true, code, closed: true });
  }

  if (path.startsWith('/api/auth/')) {
    if (request.method === 'POST') {
      const limited = await checkRate(request, env, 'auth');
      if (limited) return limited;
    }
    const authRes = await handleAuthRoutes(request, env, path);
    if (authRes) return authRes;
  }

  // 1. Nói chuyện luyện hội thoại trực tiếp với AI
  if (path === '/api/ai/converse' && request.method === 'POST') {
    const limited = await checkRate(request, env, 'converse');
    if (limited) return limited;
    const dailyBlocked = await checkDailyQuota(request, env, 'converse', 60, 200);
    if (dailyBlocked) return dailyBlocked;
    const parsedBody = await readJsonBody(request);
    if (!parsedBody.ok) return jsonResponse({ error: parsedBody.error }, parsedBody.status);
    const body = parsedBody.data;
    const vMsg = validateAiText(body.message, INPUT_LIMITS.MAX_CONVERSE_CHARS, 'Tin nhắn');
    if (!vMsg.ok) return jsonResponse({ error: vMsg.error }, 400);
    const msg = vMsg.text;
    const targetLang = normalizeLang(body.targetLang || 'ja');
    const safeTone = normalizeTone(body.tone);
    if (BLOCKED_CONTENT.test(msg)) {
      const blockedReplies = {
        ja: '申し訳ありませんが、その内容にはお答えできません。会話練習を続けましょう。',
        en: 'Sorry, I cannot respond to that content. Let us continue practicing conversation.',
        ko: '죄송하지만 해당 내용에는 답변할 수 없습니다. 회화 연습을 계속해 볼까요?',
        zh: '抱歉，我无法回答该内容。让我们继续练习对话吧。',
        vi: 'Xin lỗi, nội dung này không phù hợp. Chúng ta hãy tiếp tục luyện hội thoại nhé.',
      };
      const replyTarget = blockedReplies[targetLang] || blockedReplies.ja;
      return jsonResponse({
        replyTarget,
        replyJa: replyTarget,
        replyVi: 'Xin lỗi, nội dung này không phù hợp. Chúng ta hãy tiếp tục luyện hội thoại nhé.',
        tipVi: 'Đã áp dụng bộ lọc nội dung.',
        targetLang,
        tone: safeTone,
        provider: 'content-filter',
      });
    }
    const safeHistory = Array.isArray(body.history) ? body.history.slice(-INPUT_LIMITS.MAX_CONVERSE_HISTORY) : [];
    const reply = await converseWithAi(msg, body.scenario, body.userName, safeHistory, env, targetLang, safeTone);
    return jsonResponse(reply);
  }

  // 1b. Đọc giọng nói AI tự nhiên (Neural TTS) với fallback trình duyệt
  if (path === '/api/tts' && request.method === 'POST') {
    const limited = await checkRate(request, env, 'translate');
    if (limited) return limited;
    const dailyBlocked = await checkDailyQuota(request, env, 'tts', 60, 250);
    if (dailyBlocked) return dailyBlocked;
    const parsedBody = await readJsonBody(request);
    if (!parsedBody.ok) return jsonResponse({ error: parsedBody.error }, parsedBody.status);
    const body = parsedBody.data;
    const vTts = validateAiText(body.text, 500, 'Nội dung đọc');
    if (!vTts.ok) return jsonResponse({ error: vTts.error }, 400);
    const resTts = await synthesizeSpeech(vTts.text, body.lang || 'ja', env);
    if (!resTts.ok) {
      return jsonResponse({ ok: false, fallbackBrowser: Boolean(resTts.fallbackBrowser), provider: resTts.provider || 'browser-tts' }, 200);
    }
    return new Response(resTts.audioBuffer, {
      status: 200,
      headers: {
        'content-type': resTts.contentType || 'audio/mpeg',
        'cache-control': 'private, max-age=3600',
        'x-tts-provider': resTts.provider || 'neural',
      },
    });
  }

  // 2a. Dịch nhanh đoạn văn bản dán vào (5 ngôn ngữ, hỗ trợ Glossary, Context, Spoken ASR & Translation Memory)
  if (path === '/api/translate/text' && request.method === 'POST') {
    const limited = await checkRate(request, env, 'translate');
    if (limited) return limited;
    const dailyBlocked = await checkDailyQuota(request, env, 'translate', 120, 500);
    if (dailyBlocked) return dailyBlocked;
    const parsedBody = await readJsonBody(request);
    if (!parsedBody.ok) return jsonResponse({ error: parsedBody.error }, parsedBody.status);
    const body = parsedBody.data;
    const vText = validateAiText(body.text, INPUT_LIMITS.MAX_TRANSLATE_CHARS, 'Văn bản cần dịch');
    if (!vText.ok) return jsonResponse({ error: vText.error }, 400);
    const rawText = vText.text;
    const rawGlossary = String(body.glossary || '');
    if (rawGlossary.length > INPUT_LIMITS.MAX_GLOSSARY_CHARS) {
      return jsonResponse({ error: `Glossary quá dài (tối đa ${INPUT_LIMITS.MAX_GLOSSARY_CHARS} ký tự).` }, 400);
    }

    const src = body.sourceLang && body.sourceLang !== 'auto'
      ? normalizeLang(body.sourceLang)
      : detectLang(rawText, 'vi');
    const dst = body.targetLang && body.targetLang !== 'auto'
      ? normalizeLang(body.targetLang)
      : oppositeLang(src);
    const glossary = parseGlossary(rawGlossary);
    const tone = String(body.tone || 'polite');
    const context = Array.isArray(body.context) ? body.context.slice(-6) : [];
    const spokenMode = Boolean(body.spokenMode);
    const mem = await loadUserMemoryExamples(request, env, body.memory);
    const translateOpts = { context, spokenMode, memoryExamples: mem.items };

    const start = Date.now();
    const paragraphs = rawText.split(/\r?\n\s*\r?\n/);
    if (paragraphs.length > INPUT_LIMITS.MAX_TRANSLATE_PARAGRAPHS) {
      return jsonResponse({ error: `Quá nhiều đoạn văn trong 1 lần dịch (tối đa ${INPUT_LIMITS.MAX_TRANSLATE_PARAGRAPHS} đoạn).` }, 400);
    }
    const translatedBlocks = await mapWithConcurrency(paragraphs, 4, async (block) => {
      if (!block.trim()) return { text: '', hits: 0, provider: '' };
      return translateSegmentWithGlossary(block.trim(), src, dst, glossary, env, tone, translateOpts);
    });
    const outBlocks = translatedBlocks.map((r) => r.text);
    const glossaryHits = translatedBlocks.reduce((acc, r) => acc + (r.hits || 0), 0);
    const lastProvider = translatedBlocks.reduce((acc, r) => r.provider || acc, '');
    return jsonResponse({
      sourceLang: src,
      targetLang: dst,
      translatedText: outBlocks.join('\n\n'),
      glossaryHits,
      provider: lastProvider,
      latencyMs: Math.max(1, Date.now() - start),
    });
  }

  // 2b. Dịch tài liệu văn bản (.txt / .csv / .md) kèm Glossary
  if (path === '/api/documents/translate' && request.method === 'POST') {
    const limited = await checkRate(request, env, 'document');
    if (limited) return limited;
    const dailyBlocked = await checkDailyQuota(request, env, 'document', 15, 60);
    if (dailyBlocked) return dailyBlocked;
    let form;
    try { form = await request.formData(); } catch (_) {
      return jsonResponse({ error: 'Dữ liệu biểu mẫu không hợp lệ (cần multipart/form-data).' }, 400);
    }
    const file = form.get('file');
    const src = normalizeLang(form.get('sourceLang') || 'vi');
    const dst = normalizeLang(form.get('targetLang') || oppositeLang(src));
    const rawDocGloss = typeof form.get('glossary') === 'string' ? form.get('glossary') : '';
    const glossary = parseGlossary(rawDocGloss);
    const tone = typeof form.get('tone') === 'string' ? form.get('tone') : 'polite';

    if (!file || typeof file === 'string') {
      return jsonResponse({ error: 'Vui lòng chọn file tài liệu.' }, 400);
    }
    if (file.size > INPUT_LIMITS.MAX_FILE_BYTES) {
      return jsonResponse({ error: 'File quá lớn (tối đa 512KB trên bản Cloudflare Workers).' }, 413);
    }
    if (rawDocGloss.length > INPUT_LIMITS.MAX_GLOSSARY_CHARS) {
      return jsonResponse({ error: `Glossary quá dài (tối đa ${INPUT_LIMITS.MAX_GLOSSARY_CHARS} ký tự).` }, 400);
    }
    const name = file.name || 'document.txt';
    const lower = name.toLowerCase();
    if (!lower.endsWith('.txt') && !lower.endsWith('.csv') && !lower.endsWith('.md')) {
      return jsonResponse({
        error: 'Bản Cloudflare Workers hỗ trợ dịch trực tiếp .txt, .csv, .md. Với file Word (.docx), Excel (.xlsx), PDF hãy dùng bản Spring Boot local/Docker.',
      }, 400);
    }

    const rawText = await file.text();
    const lines = rawText.split(/\r?\n/);
    if (lines.length > 150) {
      return jsonResponse({ error: 'File quá dài cho bản miễn phí (tối đa 150 dòng/lần để chống spam quota AI). Hãy chia nhỏ file hoặc dùng bản Spring Boot.' }, 400);
    }
    const outLines = [];
    let translatedSegments = 0;
    let glossaryHits = 0;
    const MAX_CSV_CELLS = 300;

    for (const line of lines) {
      if (!line.trim()) {
        outLines.push('');
        continue;
      }
      if (lower.endsWith('.csv')) {
        const cells = line.split(',');
        const translatedCells = [];
        for (const c of cells) {
          if (!c.trim() || /^\d+([.,]\d+)?$/.test(c.trim())) {
            translatedCells.push(c);
          } else {
            if (translatedSegments >= MAX_CSV_CELLS) {
              return jsonResponse({ error: `File CSV vượt quá giới hạn ${MAX_CSV_CELLS} ô dịch/lần trên bản Cloudflare Workers. Hãy chia nhỏ file hoặc dùng bản Spring Boot.` }, 400);
            }
            const r = await translateSegmentWithGlossary(c.trim().slice(0, 600), src, dst, glossary, env, tone);
            translatedSegments++;
            glossaryHits += r.hits;
            translatedCells.push(r.text);
          }
        }
        outLines.push(translatedCells.join(','));
      } else {
        const r = await translateSegmentWithGlossary(line.slice(0, 1500), src, dst, glossary, env, tone);
        translatedSegments++;
        glossaryHits += r.hits;
        outLines.push(r.text);
      }
    }

    const dot = name.lastIndexOf('.');
    const outputFilename = dot > 0 ? `${name.slice(0, dot)}_${dst}${name.slice(dot)}` : `${name}_${dst}.txt`;
    return jsonResponse({
      outputFilename,
      translatedSegments,
      glossaryHits,
      content: outLines.join('\n'),
    });
  }

  // 3. Phòng họp & WebSocket (/ws, /api/rooms, /api/rooms/:code/:action)
  const roomRes = await handleRoomRoutes(request, env, url, path, {
    checkRate,
    checkDailyQuota,
    loadUserMemoryExamples,
  });
  if (roomRes) return roomRes;

  return env.ASSETS.fetch(request);
}
