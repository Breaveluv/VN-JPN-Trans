// JP-VN Translate · Cloudflare Worker Router (đã tách module gọn gàng)
// Export RoomHub Durable Object và định tuyến toàn bộ API + Assets

import {
  RATE_LIMITS, INPUT_LIMITS, MAX_CHAT_DAILY_GUEST, MAX_CHAT_DAILY_USER, BLOCKED_CONTENT, SESSION_COOKIE, PLAN_LIMITS,
  normalizeCode, isValidRoomCode, randomRoomCode, normalizeLang, detectLang, oppositeLang,
  nowTimeStr, jsonResponse, parseGlossary, clientIp, normalizePlan, readCookie, safeEqual, validateAiText,
  readJsonBody,
} from './utils.js';
import {
  normalizeTone, translateText, translateSegmentWithGlossary, transcribeWithWhisper,
  converseWithAi, synthesizeSpeech, exportMemoryToFineTuneJsonl,
} from './ai.js';
import { createDailySession } from './daily.js';
import { handleAuthRoutes, getSessionUser, callAccountStore } from './accounts.js';
import { handleBillingRoutes } from './billing.js';
import { RoomHub } from './room-hub.js';

export { RoomHub };

async function checkRate(request, env, bucket) {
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

async function checkDailyQuota(request, env, action, guestLimit, userLimit) {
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

function readRoomToken(request, url) {
  return request.headers.get('x-room-token') || url.searchParams.get('token') || '';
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

async function loadUserMemoryExamples(request, env, extraList = []) {
  const merged = Array.isArray(extraList) ? extraList.slice(0, 30) : [];
  const token = readCookie(request, SESSION_COOKIE);
  if (token) {
    try {
      const res = await callAccountStore(env, 'memory-list', { token });
      if (res.status === 200 && Array.isArray(res.data?.items)) {
        merged.unshift(...res.data.items);
      }
    } catch (_) {}
  }
  return merged;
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

async function translateForRoomRecipients(stub, text, src, primaryDst, glossary, tone, env, options = {}) {
  const targetSet = new Set();
  if (primaryDst && primaryDst !== src) targetSet.add(primaryDst);
  try {
    const r = await stub.fetch('https://room/recipient-langs');
    if (r.ok) {
      const data = await r.json().catch(() => ({}));
      if (Array.isArray(data.languages)) {
        for (const l of data.languages) {
          const norm = normalizeLang(l);
          if (norm && norm !== src) targetSet.add(norm);
        }
      }
    }
  } catch (_) {}
  const targets = Array.from(targetSet).slice(0, 4);
  if (!targets.length) targets.push(primaryDst || oppositeLang(src));

  const runOne = async (dstLang) => {
    const tr = glossary.length
      ? await translateSegmentWithGlossary(text, src, dstLang, glossary, env, tone, options).then((r) => ({ translatedText: r.text, provider: r.provider }))
      : await translateText(text, src, dstLang, env, tone, options);
    return [dstLang, tr];
  };

  const results = await Promise.all(targets.map(runOne));
  const translations = {};
  let primaryResult = { translatedText: text, provider: 'same-lang' };
  for (const [dstLang, tr] of results) {
    translations[dstLang] = tr.translatedText;
    if (dstLang === primaryDst || primaryResult.provider === 'same-lang') {
      primaryResult = tr;
    }
  }
  return { translatedText: primaryResult.translatedText, provider: primaryResult.provider, translations };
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

    // 0. Tài khoản & phiên đăng nhập (/api/auth/*) và Không gian cá nhân (/api/me/*)
    if (path === '/api/me/history' && request.method === 'GET') {
      const token = readCookie(request, SESSION_COOKIE);
      if (!token) return jsonResponse({ error: 'Vui lòng đăng nhập để xem lịch sử.' }, 401);
      const res = await callAccountStore(env, 'history-list', { token });
      return jsonResponse(res.data, res.status);
    }

    if (path === '/api/me/glossaries') {
      const token = readCookie(request, SESSION_COOKIE);
      if (!token) return jsonResponse({ error: 'Vui lòng đăng nhập để quản lý Glossary.' }, 401);
      if (request.method === 'GET') {
        const res = await callAccountStore(env, 'glossary-list', { token });
        return jsonResponse(res.data, res.status);
      }
      if (request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const res = await callAccountStore(env, 'glossary-save', { ...body, token });
        return jsonResponse(res.data, res.status);
      }
      if (request.method === 'DELETE') {
        const body = await request.json().catch(() => ({}));
        const res = await callAccountStore(env, 'glossary-delete', { id: body.id || url.searchParams.get('id'), token });
        return jsonResponse(res.data, res.status);
      }
    }

    if (path === '/api/me/memory') {
      const token = readCookie(request, SESSION_COOKIE);
      if (!token) return jsonResponse({ error: 'Vui lòng đăng nhập để dùng Bộ nhớ dịch.' }, 401);
      if (request.method === 'GET') {
        const res = await callAccountStore(env, 'memory-list', { token });
        return jsonResponse(res.data, res.status);
      }
      if (request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const res = await callAccountStore(env, 'memory-save', { ...body, token });
        return jsonResponse(res.data, res.status);
      }
      if (request.method === 'DELETE') {
        const body = await request.json().catch(() => ({}));
        const res = await callAccountStore(env, 'memory-delete', { id: body.id || url.searchParams.get('id'), token });
        return jsonResponse(res.data, res.status);
      }
    }

    if (path === '/api/me/memory/export' && request.method === 'GET') {
      const token = readCookie(request, SESSION_COOKIE);
      if (!token) return jsonResponse({ error: 'Vui lòng đăng nhập để xuất dữ liệu huấn luyện.' }, 401);
      const res = await callAccountStore(env, 'memory-list', { token });
      if (res.status !== 200) return jsonResponse(res.data, res.status);
      const jsonl = exportMemoryToFineTuneJsonl(res.data?.items || []);
      return new Response(jsonl, {
        status: 200,
        headers: {
          'content-type': 'application/x-ndjson; charset=utf-8',
          'content-disposition': 'attachment; filename="jpvn-training-dataset.jsonl"',
        },
      });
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

    // 1. Danh sách phòng đang mở & Tạo phòng mới
    if (path === '/api/rooms' && request.method === 'GET') {
      const lobby = env.ROOM_HUB.get(env.ROOM_HUB.idFromName('__LOBBY__'));
      return lobby.fetch('https://room/lobby-list');
    }

    if (path === '/api/rooms' && request.method === 'POST') {
      const limited = await checkRate(request, env, 'create-room');
      if (limited) return limited;
      const dailyRoomBlocked = await checkDailyQuota(request, env, 'create-room', 15, 60);
      if (dailyRoomBlocked) return dailyRoomBlocked;
      const body = await request.json().catch(() => ({}));
      const user = await getSessionUser(request, env);
      const code = randomRoomCode();
      const language = body.language || 'Tiếng Việt';
      const hostName = (body.hostName || '').trim() || user?.name || 'Chủ phòng';
      const password = (body.password || '').trim();
      // Nếu đã đăng nhập, lấy gói từ tài khoản; khách chưa đăng nhập tối đa là gói Free
      const effectivePlan = user ? normalizePlan(user.plan) : 'free';
      const durationLimitMinutes = body.durationLimitMinutes;

      const stub = env.ROOM_HUB.get(env.ROOM_HUB.idFromName(code));
      const initRes = await stub.fetch('https://room/init', {
        method: 'POST',
        body: JSON.stringify({
          code, language, hostName, hostEmail: user?.email || '',
          password, plan: effectivePlan, durationLimitMinutes,
        }),
      });
      const info = await initRes.json();
      const lobby = env.ROOM_HUB.get(env.ROOM_HUB.idFromName('__LOBBY__'));
      await lobby.fetch('https://room/lobby-add', {
        method: 'POST',
        body: JSON.stringify(info),
      });
      return jsonResponse(info);
    }

    // 1b. Nói chuyện luyện hội thoại trực tiếp với AI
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

    // 1c. Đọc giọng nói AI tự nhiên (Neural TTS) với fallback trình duyệt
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

    // 2a. Dịch nhanh đoạn văn bản dán vào (5 ngôn ngữ, hỗ trợ Glossary)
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
      const memoryExamples = await loadUserMemoryExamples(request, env, body.memory);
      const translateOpts = { context, spokenMode, memoryExamples };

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
      const glossary = parseGlossary(String(form.get('glossary') || ''));
      const tone = String(form.get('tone') || 'polite');

      if (!file || typeof file === 'string') {
        return jsonResponse({ error: 'Vui lòng chọn file tài liệu.' }, 400);
      }
      if (file.size > INPUT_LIMITS.MAX_FILE_BYTES) {
        return jsonResponse({ error: 'File quá lớn (tối đa 512KB trên bản Cloudflare Workers).' }, 413);
      }
      if (String(form.get('glossary') || '').length > INPUT_LIMITS.MAX_GLOSSARY_CHARS) {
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

    // 3. WebSocket kết nối phòng (kèm kiểm tra token mật khẩu trong RoomHub)
    if (path === '/ws') {
      const code = normalizeCode(url.searchParams.get('room'));
      if (!isValidRoomCode(code)) return new Response('Invalid room code', { status: 400 });
      const stub = env.ROOM_HUB.get(env.ROOM_HUB.idFromName(code));
      return stub.fetch(request);
    }

    // 4. API theo phòng: /api/rooms/{code}/{action}
    const match = path.match(/^\/api\/rooms\/([^/]+)\/([^/]+)$/);
    if (match) {
      let rawCode = '';
      try { rawCode = decodeURIComponent(match[1]); } catch (_) {
        return jsonResponse({ error: 'Mã phòng không hợp lệ.' }, 400);
      }
      const code = normalizeCode(rawCode);
      if (!isValidRoomCode(code)) return jsonResponse({ error: 'Mã phòng không hợp lệ (định dạng XXXX-XXXX).' }, 400);
      const action = match[2];
      const stub = env.ROOM_HUB.get(env.ROOM_HUB.idFromName(code));
      const token = readRoomToken(request, url);
      const tokenQs = token ? `?token=${encodeURIComponent(token)}` : '';

      if (action === 'status' && request.method === 'GET') return stub.fetch(`https://room/status${tokenQs}`);
      if (action === 'verify' && request.method === 'POST') {
        const limited = await checkRate(request, env, 'verify');
        if (limited) return limited;
        const fwdHeaders = token ? { 'x-room-token': token } : {};
        return stub.fetch('https://room/verify', { method: 'POST', headers: fwdHeaders, body: await request.text() });
      }
      if (action === 'upgrade' && request.method === 'POST') {
        const user = await getSessionUser(request, env);
        if (!user) {
          return jsonResponse({ ok: false, requireLogin: true, error: 'Vui lòng đăng nhập tài khoản để nâng cấp gói phòng họp.' }, 401);
        }
        const parsedUp = await readJsonBody(request);
        if (!parsedUp.ok) return jsonResponse({ ok: false, error: parsedUp.error }, parsedUp.status);
        const body = parsedUp.data;
        const requestedPlan = normalizePlan(body.plan || user.plan);
        const userPlan = normalizePlan(user.plan);
        if (env.BILLING_WEBHOOK_SECRET && PLAN_LIMITS[requestedPlan] > PLAN_LIMITS[userPlan]) {
          return jsonResponse({
            ok: false,
            requirePayment: true,
            error: `Tài khoản hiện đang ở gói ${userPlan.toUpperCase()}. Vui lòng thanh toán nâng cấp gói ${requestedPlan.toUpperCase()} qua VietQR ở trang chủ trước khi gia hạn phòng.`,
          }, 402);
        }
        const targetPlan = env.BILLING_WEBHOOK_SECRET ? userPlan : requestedPlan;
        // Chỉ cho phép nâng gói tài khoản trực tiếp ở chế độ demo (chưa cấu hình BILLING_WEBHOOK_SECRET)
        if (!env.BILLING_WEBHOOK_SECRET) {
          await callAccountStore(env, 'plan', { token: readCookie(request, SESSION_COOKIE), plan: targetPlan });
        }
        const upRes = await stub.fetch(`https://room/upgrade${tokenQs}`, {
          method: 'POST',
          body: JSON.stringify({ plan: targetPlan, durationLimitMinutes: body.durationLimitMinutes }),
        });
        const upData = await upRes.clone().json().catch(() => ({}));
        if (upData.ok) {
          const lobby = env.ROOM_HUB.get(env.ROOM_HUB.idFromName('__LOBBY__'));
          await lobby.fetch('https://room/lobby-upgrade', {
            method: 'POST',
            body: JSON.stringify({
              code,
              plan: upData.plan,
              durationLimitMinutes: upData.durationLimitMinutes,
              maxParticipants: upData.maxParticipants,
            }),
          });
        }
        return upRes;
      }
      if (action === 'moderate' && request.method === 'POST') {
        return stub.fetch(`https://room/moderate${tokenQs}`, { method: 'POST', body: await request.text() });
      }
      if (action === 'metrics' && request.method === 'GET') return stub.fetch(`https://room/metrics${tokenQs}`);
      if (action === 'transcript' && request.method === 'GET') return stub.fetch(`https://room/transcript${tokenQs}`);
      if (action === 'transcript.txt' && request.method === 'GET') return stub.fetch(`https://room/transcript.txt${tokenQs}`);
      if (action === 'transcript.srt' && request.method === 'GET') return stub.fetch(`https://room/transcript.srt${tokenQs}`);
      if (action === 'transcript.vtt' && request.method === 'GET') return stub.fetch(`https://room/transcript.vtt${tokenQs}`);
      if (action === 'daily' && request.method === 'GET') {
        const guard = await stub.fetch(`https://room/guard${tokenQs}`);
        if (!guard.ok) return guard;
        const st = await (await stub.fetch('https://room/status')).json().catch(() => ({}));
        return jsonResponse(await createDailySession(code, env, st.maxParticipants || 2, st.durationLimitMinutes || 120));
      }
      if (action === 'summary' && request.method === 'POST') {
        const limited = await checkRate(request, env, 'converse');
        if (limited) return limited;
        const dailyBlocked = await checkDailyQuota(request, env, 'summary', 5, 30);
        if (dailyBlocked) return dailyBlocked;
        const sumRes = await stub.fetch(`https://room/summary${tokenQs}`, { method: 'POST' });
        if (sumRes.ok) {
          const sessionTok = readCookie(request, SESSION_COOKIE);
          if (sessionTok) {
            const sumData = await sumRes.clone().json().catch(() => null);
            const st = await (await stub.fetch('https://room/status')).json().catch(() => ({}));
            if (sumData) {
              await callAccountStore(env, 'history-add', {
                token: sessionTok,
                item: {
                  code,
                  title: sumData.title,
                  language: st.language || 'Tiếng Việt',
                  durationSeconds: st.createdAt ? Math.max(1, Math.floor((Date.now() - st.createdAt) / 1000)) : 0,
                  transcriptCount: st.transcriptCount || 0,
                  summaryVi: sumData.summaryVi || '',
                  markdown: sumData.markdown || '',
                },
              }).catch(() => {});
            }
          }
        }
        return sumRes;
      }
      if (action === 'leave' && request.method === 'POST') {
        const leaveBody = await request.json().catch(() => ({}));
        const token = request.headers.get('x-room-token') || url.searchParams.get('token') || '';
        const leaveRes = await stub.fetch(`https://room/leave?token=${encodeURIComponent(token)}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(leaveBody || {}),
        });
        const leaveData = await leaveRes.clone().json().catch(() => ({}));
        const statusRes = await stub.fetch('https://room/status');
        const st = await statusRes.json().catch(() => ({}));
        const sessionTok = readCookie(request, SESSION_COOKIE);
        if (sessionTok && (leaveData.transcriptCount > 0 || leaveData.durationSeconds > 5)) {
          await callAccountStore(env, 'history-add', {
            token: sessionTok,
            item: {
              code,
              title: `Phòng họp ${code}`,
              language: st.language || 'Tiếng Việt',
              durationSeconds: leaveData.durationSeconds || 0,
              transcriptCount: leaveData.transcriptCount || 0,
            },
          }).catch(() => {});
        }
        if (!st.exists) {
          const lobby = env.ROOM_HUB.get(env.ROOM_HUB.idFromName('__LOBBY__'));
          await lobby.fetch('https://room/lobby-remove', { method: 'POST', body: JSON.stringify({ code }) });
        }
        return leaveRes;
      }
      if (action === 'chat' && request.method === 'POST') {
        const limited = await checkRate(request, env, 'chat');
        if (limited) return limited;
        const guard = await stub.fetch(`https://room/guard${tokenQs}`);
        if (!guard.ok) return guard;
        // Giới hạn tổng lượt chatbot theo ngày theo tài khoản (hoặc theo IP nếu là khách) để tránh tạo nhiều phòng vượt quota
        const user = await getSessionUser(request, env);
        const quotaId = user ? `user:${user.email}` : `ip:${clientIp(request)}`;
        const dailyLimit = user ? MAX_CHAT_DAILY_USER : MAX_CHAT_DAILY_GUEST;
        try {
          const qStub = env.ROOM_HUB.get(env.ROOM_HUB.idFromName(`__QUOTA__${quotaId}`));
          const qRes = await qStub.fetch('https://room/daily-quota', {
            method: 'POST',
            body: JSON.stringify({ action: 'chat', limit: dailyLimit }),
          });
          const qData = await qRes.json();
          if (!qData.allowed) {
            return jsonResponse({
              allowed: false,
              answerVi: `Bạn đã dùng hết hạn mức ${dailyLimit} lượt trợ lý AI trong ngày hôm nay (tính theo ${user ? 'tài khoản' : 'địa chỉ IP'}).`,
              answerJa: `本日のAIアシスタント利用上限（${dailyLimit}回）に達しました。`,
              usedTurns: dailyLimit,
              remainingTurns: 0,
              provider: 'daily-quota',
              notice: 'Đã đạt giới hạn ngày',
            }, 429);
          }
        } catch (err) {
          console.warn('chat daily quota error:', err?.message || err);
        }
        return stub.fetch(`https://room/chat${tokenQs}`, { method: 'POST', body: await request.text() });
      }

      if (action === 'utterance' && request.method === 'POST') {
        const limited = await checkRate(request, env, 'utterance');
        if (limited) return limited;
        const dailyUttBlocked = await checkDailyQuota(request, env, 'utterance', 400, 1500);
        if (dailyUttBlocked) return dailyUttBlocked;
        const guard = await stub.fetch(`https://room/guard${tokenQs}`);
        if (!guard.ok) return guard;
        const guardData = await guard.json().catch(() => ({}));
        const recentContext = Array.isArray(guardData.recentContext) ? guardData.recentContext : [];

        const start = Date.now();
        const parsedUtt = await readJsonBody(request);
        if (!parsedUtt.ok) return jsonResponse({ error: parsedUtt.error }, parsedUtt.status);
        const req = parsedUtt.data;
        const vUtt = validateAiText(req.text, INPUT_LIMITS.MAX_UTTERANCE_CHARS, 'Câu hội thoại');
        if (!vUtt.ok) return jsonResponse({ error: vUtt.error }, 400);
        const text = vUtt.text;
        const rawGloss = String(req.glossary || '');
        if (rawGloss.length > INPUT_LIMITS.MAX_GLOSSARY_CHARS) {
          return jsonResponse({ error: `Glossary quá dài (tối đa ${INPUT_LIMITS.MAX_GLOSSARY_CHARS} ký tự).` }, 400);
        }

        const src = detectLang(text, req.langHint);
        const requestedDst = req.targetLang ? normalizeLang(req.targetLang) : '';
        const dst = (requestedDst && requestedDst !== src) ? requestedDst : oppositeLang(src, req.langHint);
        const glossary = parseGlossary(rawGloss);
        const tone = String(req.tone || 'polite');
        const isProvisional = Boolean(req.provisional);
        const memoryExamples = await loadUserMemoryExamples(request, env, req.memory);
        const translateOpts = { context: recentContext, spokenMode: true, memoryExamples };
        // Bản tạm thời (provisional) chỉ dịch 1 ngôn ngữ đích chính để giữ độ trễ < 2s và tiết kiệm quota AI
        const tr = isProvisional
          ? await (glossary.length
            ? translateSegmentWithGlossary(text, src, dst, glossary, env, tone, translateOpts).then((r) => ({ translatedText: r.text, provider: r.provider, translations: { [dst]: r.text } }))
            : translateText(text, src, dst, env, tone, translateOpts).then((r) => ({ translatedText: r.translatedText, provider: r.provider, translations: { [dst]: r.translatedText } })))
          : await translateForRoomRecipients(stub, text, src, dst, glossary, tone, env, translateOpts);
        const event = {
          utteranceId: req.utteranceId || crypto.randomUUID(),
          senderId: req.senderId || '',
          roomCode: code,
          speaker: req.speaker || 'Bạn',
          sourceLang: src,
          targetLang: dst,
          originalText: text,
          translatedText: tr.translatedText,
          translations: tr.translations,
          provisional: isProvisional,
          latencyMs: Math.max(1, Date.now() - start),
          provider: tr.provider,
          time: nowTimeStr(),
        };
        await stub.fetch('https://room/broadcast', { method: 'POST', body: JSON.stringify(event) });
        return jsonResponse(event);
      }

      if (action === 'audio' && request.method === 'POST') {
        const limited = await checkRate(request, env, 'utterance');
        if (limited) return limited;
        const dailyAudioBlocked = await checkDailyQuota(request, env, 'audio', 150, 600);
        if (dailyAudioBlocked) return dailyAudioBlocked;
        const guard = await stub.fetch(`https://room/guard${tokenQs}`);
        if (!guard.ok) return guard;
        const guardData = await guard.json().catch(() => ({}));
        const recentContext = Array.isArray(guardData.recentContext) ? guardData.recentContext : [];

        const start = Date.now();
        let form;
        try { form = await request.formData(); } catch (_) {
          return jsonResponse({ error: 'Dữ liệu audio không hợp lệ (cần multipart/form-data).' }, 400);
        }
        const audio = form.get('audio');
        const speaker = form.get('speaker') || 'Bạn';
        const senderId = form.get('senderId') || '';
        const langHint = form.get('langHint') || 'vi';
        const requestedDst = form.get('targetLang') ? normalizeLang(form.get('targetLang')) : '';
        const tone = String(form.get('tone') || 'polite');
        const rawGloss = String(form.get('glossary') || '').slice(0, INPUT_LIMITS.MAX_GLOSSARY_CHARS);
        const utteranceId = form.get('utteranceId') || crypto.randomUUID();

        if (!audio || typeof audio === 'string') return jsonResponse({ error: 'Đoạn audio rỗng' }, 400);
        if (audio.size > INPUT_LIMITS.MAX_AUDIO_BYTES) return jsonResponse({ error: 'Đoạn audio quá lớn (tối đa 2MB).' }, 413);

        const stt = await transcribeWithWhisper(audio, audio.name, langHint, env);
        if (!stt.ok) return jsonResponse({ receivedBytes: audio.size, cloudAsrEnabled: false, ...stt });
        if (!stt.text) return jsonResponse({ status: 'silence' });

        const dst = (requestedDst && requestedDst !== stt.detectedLang) ? requestedDst : oppositeLang(stt.detectedLang, langHint);
        const glossary = parseGlossary(rawGloss);
        const memoryExamples = await loadUserMemoryExamples(request, env);
        const tr = await translateForRoomRecipients(stub, stt.text, stt.detectedLang, dst, glossary, tone, env, { context: recentContext, spokenMode: true, memoryExamples });
        const event = {
          utteranceId,
          senderId,
          roomCode: code,
          speaker,
          sourceLang: stt.detectedLang,
          targetLang: dst,
          originalText: stt.text,
          translatedText: tr.translatedText,
          translations: tr.translations,
          provisional: false,
          latencyMs: Math.max(1, Date.now() - start),
          provider: `${stt.provider}+${tr.provider}`,
          time: nowTimeStr(),
        };
        await stub.fetch('https://room/broadcast', { method: 'POST', body: JSON.stringify(event) });
        return jsonResponse(event);
      }
    }

    return env.ASSETS.fetch(request);
}
