// Định tuyến WebSocket & API phòng họp (/ws, /api/rooms, /api/rooms/:code/:action)
import {
  INPUT_LIMITS, MAX_CHAT_DAILY_GUEST, MAX_CHAT_DAILY_USER, SESSION_COOKIE, PLAN_LIMITS,
  normalizeCode, isValidRoomCode, randomRoomCode, normalizeLang, detectLang, oppositeLang,
  nowTimeStr, jsonResponse, parseGlossary, normalizePlan, readCookie, validateAiText,
  readJsonBody, sanitizeUserName,
} from './utils.js';
import {
  translateText, translateSegmentWithGlossary, transcribeWithWhisper,
} from './ai.js';
import { createDailySession } from './daily.js';
import { getSessionUser, callAccountStore } from './accounts.js';

function readRoomToken(request, url) {
  return request.headers.get('x-room-token') || url.searchParams.get('token') || '';
}

function readFormText(form, key, fallback = '') {
  const val = form.get(key);
  return typeof val === 'string' ? val : fallback;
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
      ? await translateSegmentWithGlossary(text, src, dstLang, glossary, env, tone, options)
        .then((r) => ({ translatedText: r.text, provider: r.provider }))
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

async function publishRoomSubtitle(stub, env, {
  code,
  text,
  src,
  dst,
  glossary,
  tone,
  isProvisional,
  recentContext,
  memoryExamples,
  allowMemoryShortCircuit,
  speaker,
  utteranceId,
  senderId,
  startMs,
  providerPrefix = '',
}) {
  const translateOpts = {
    context: recentContext,
    spokenMode: true,
    memoryExamples,
    allowMemoryShortCircuit,
  };
  // Bản tạm thời (provisional) chỉ dịch 1 ngôn ngữ đích chính để giữ độ trễ < 2s và tiết kiệm quota AI
  const tr = isProvisional
    ? await (glossary.length
      ? translateSegmentWithGlossary(text, src, dst, glossary, env, tone, translateOpts)
        .then((r) => ({ translatedText: r.text, provider: r.provider, translations: { [dst]: r.text } }))
      : translateText(text, src, dst, env, tone, translateOpts)
        .then((r) => ({ translatedText: r.translatedText, provider: r.provider, translations: { [dst]: r.translatedText } })))
    : await translateForRoomRecipients(stub, text, src, dst, glossary, tone, env, translateOpts);

  const event = {
    utteranceId: String(utteranceId || '').trim().slice(0, 64) || crypto.randomUUID(),
    senderId: String(senderId || '').trim().slice(0, 64),
    roomCode: code,
    speaker: sanitizeUserName(speaker, 'Bạn'),
    sourceLang: src,
    targetLang: dst,
    originalText: text,
    translatedText: tr.translatedText,
    translations: tr.translations,
    provisional: Boolean(isProvisional),
    latencyMs: Math.max(1, Date.now() - startMs),
    provider: providerPrefix ? `${providerPrefix}+${tr.provider}` : tr.provider,
    time: nowTimeStr(),
  };
  await stub.fetch('https://room/broadcast', { method: 'POST', body: JSON.stringify(event) });
  return jsonResponse(event);
}

export async function handleRoomRoutes(request, env, url, path, deps) {
  const { checkRate, checkDailyQuota, loadUserMemoryExamples } = deps;

  // 1. WebSocket kết nối phòng (kèm kiểm tra token trong RoomHub)
  if (path === '/ws') {
    const code = normalizeCode(url.searchParams.get('room'));
    if (!isValidRoomCode(code)) return new Response('Invalid room code', { status: 400 });
    const stub = env.ROOM_HUB.get(env.ROOM_HUB.idFromName(code));
    return stub.fetch(request);
  }

  // 2. Danh sách phòng đang mở & Tạo phòng mới
  if (path === '/api/rooms' && request.method === 'GET') {
    const lobby = env.ROOM_HUB.get(env.ROOM_HUB.idFromName('__LOBBY__'));
    return lobby.fetch('https://room/lobby-list');
  }

  if (path === '/api/rooms' && request.method === 'POST') {
    const limited = await checkRate(request, env, 'create-room');
    if (limited) return limited;
    const dailyRoomBlocked = await checkDailyQuota(request, env, 'create-room', 15, 60);
    if (dailyRoomBlocked) return dailyRoomBlocked;
    const parsedBody = await readJsonBody(request);
    if (!parsedBody.ok) return jsonResponse({ error: parsedBody.error }, parsedBody.status);
    const body = parsedBody.data;
    const user = await getSessionUser(request, env);
    const code = randomRoomCode();
    const language = body.language || 'Tiếng Việt';
    const hostName = sanitizeUserName(body.hostName || user?.name, 'Chủ phòng');
    const password = String(body.password || '').trim();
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

  // 3. API theo phòng: /api/rooms/{code}/{action}
  const match = path.match(/^\/api\/rooms\/([^/]+)\/([^/]+)$/);
  if (!match) return null;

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
    const parsedVerify = await readJsonBody(request);
    if (!parsedVerify.ok) return jsonResponse({ error: parsedVerify.error }, parsedVerify.status);
    return stub.fetch('https://room/verify', { method: 'POST', headers: fwdHeaders, body: JSON.stringify(parsedVerify.data) });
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
    const parsedMod = await readJsonBody(request);
    if (!parsedMod.ok) return jsonResponse({ error: parsedMod.error }, parsedMod.status);
    return stub.fetch(`https://room/moderate${tokenQs}`, { method: 'POST', body: JSON.stringify(parsedMod.data) });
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
    const parsedLeave = await readJsonBody(request);
    if (!parsedLeave.ok) return jsonResponse({ error: parsedLeave.error }, parsedLeave.status);
    const leaveBody = parsedLeave.data;
    const leaveRes = await stub.fetch(`https://room/leave?token=${encodeURIComponent(token)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(leaveBody || {}),
    });
    const leaveData = await leaveRes.clone().json().catch(() => ({}));
    const st = await (await stub.fetch('https://room/status')).json().catch(() => ({}));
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
    const parsedChat = await readJsonBody(request);
    if (!parsedChat.ok) return jsonResponse({ error: parsedChat.error }, parsedChat.status);
    const guard = await stub.fetch(`https://room/guard${tokenQs}`);
    if (!guard.ok) return guard;
    const chatQuotaBlocked = await checkDailyQuota(
      request,
      env,
      'chat',
      MAX_CHAT_DAILY_GUEST,
      MAX_CHAT_DAILY_USER,
      ({ limit, user }) => jsonResponse({
        allowed: false,
        answerVi: `Bạn đã dùng hết hạn mức ${limit} lượt trợ lý AI trong ngày hôm nay (tính theo ${user ? 'tài khoản' : 'địa chỉ IP'}).`,
        answerJa: `本日のAIアシスタント利用上限（${limit}回）に達しました。`,
        usedTurns: limit,
        remainingTurns: 0,
        provider: 'daily-quota',
        notice: 'Đã đạt giới hạn ngày',
      }, 429),
    );
    if (chatQuotaBlocked) return chatQuotaBlocked;
    return stub.fetch(`https://room/chat${tokenQs}`, { method: 'POST', body: JSON.stringify(parsedChat.data) });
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

    const startMs = Date.now();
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
    const mem = await loadUserMemoryExamples(request, env, req.memory);

    return publishRoomSubtitle(stub, env, {
      code,
      text,
      src,
      dst,
      glossary: parseGlossary(rawGloss),
      tone: String(req.tone || 'polite'),
      isProvisional: Boolean(req.provisional),
      recentContext,
      memoryExamples: mem.items,
      // Khách không đăng nhập chỉ dùng bộ nhớ cục bộ làm gợi ý few-shot, không short-circuit broadcast cho người khác
      allowMemoryShortCircuit: mem.fromServer,
      speaker: req.speaker,
      utteranceId: req.utteranceId,
      senderId: req.senderId,
      startMs,
    });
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

    const startMs = Date.now();
    let form;
    try { form = await request.formData(); } catch (_) {
      return jsonResponse({ error: 'Dữ liệu audio không hợp lệ (cần multipart/form-data).' }, 400);
    }
    const audio = form.get('audio');
    const speaker = readFormText(form, 'speaker', 'Bạn');
    const senderId = readFormText(form, 'senderId', '');
    const langHint = readFormText(form, 'langHint', 'vi');
    const rawTarget = readFormText(form, 'targetLang', '');
    const requestedDst = rawTarget ? normalizeLang(rawTarget) : '';
    const tone = readFormText(form, 'tone', 'polite');
    const rawGloss = readFormText(form, 'glossary', '').slice(0, INPUT_LIMITS.MAX_GLOSSARY_CHARS);
    const utteranceId = readFormText(form, 'utteranceId', '');
    const rawMem = readFormText(form, 'memory', '');
    let guestMemory = [];
    if (rawMem) {
      try {
        const parsedMem = JSON.parse(rawMem);
        if (Array.isArray(parsedMem)) guestMemory = parsedMem;
      } catch (_) {}
    }

    if (!audio || typeof audio === 'string') return jsonResponse({ error: 'Đoạn audio rỗng' }, 400);
    if (audio.size > INPUT_LIMITS.MAX_AUDIO_BYTES) return jsonResponse({ error: 'Đoạn audio quá lớn (tối đa 2MB).' }, 413);

    const stt = await transcribeWithWhisper(audio, audio.name, langHint, env);
    if (!stt.ok) return jsonResponse({ receivedBytes: audio.size, cloudAsrEnabled: false, ...stt });
    if (!stt.text) return jsonResponse({ status: 'silence' });

    const dst = (requestedDst && requestedDst !== stt.detectedLang) ? requestedDst : oppositeLang(stt.detectedLang, langHint);
    const mem = await loadUserMemoryExamples(request, env, guestMemory);

    return publishRoomSubtitle(stub, env, {
      code,
      text: stt.text,
      src: stt.detectedLang,
      dst,
      glossary: parseGlossary(rawGloss),
      tone,
      isProvisional: false,
      recentContext,
      memoryExamples: mem.items,
      allowMemoryShortCircuit: mem.fromServer,
      speaker,
      utteranceId,
      senderId,
      startMs,
      providerPrefix: stt.provider,
    });
  }

  return null;
}
