// Durable Object RoomHub — một class đảm nhiệm nhiều vai trò theo tên instance:
//   <MÃ PHÒNG>   : phòng họp (WebSocket, phụ đề, transcript, chatbot, thời lượng)
//   __LOBBY__    : danh sách phòng đang mở
//   __RATE__<ip> : bộ đếm giới hạn tần suất theo IP
//   __USERS__    : tài khoản & phiên đăng nhập
import {
  MAX_CHAT_TURNS, MAX_PARTICIPANTS, PROVISIONAL_TARGET_MS, FINAL_TARGET_MS, BLOCKED_CONTENT, INPUT_LIMITS,
  normalizeCode, normalizeLang, nowTimeStr, jsonResponse, normalizePlan, resolveDurationMinutes, maxParticipantsForPlan,
  hashRoomPassword, safeEqual, randomToken, validateAiText, sanitizeUserName,
} from './utils.js';
import { askBilingualBot, generateMeetingSummary } from './ai.js';
import { handleLobby } from './lobby.js';
import { handleAccountStore } from './accounts.js';
import { handleBillingStore } from './billing.js';

const JOIN_TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
const CLEANUP_AFTER_CLOSE_MS = 24 * 60 * 60 * 1000;
const TRANSCRIPT_PAGE_SIZE = 40;

function formatCueTime(ms, isVtt) {
  const safe = Math.max(0, Math.floor(Number(ms) || 0));
  const h = Math.floor(safe / 3600000);
  const m = Math.floor((safe % 3600000) / 60000);
  const s = Math.floor((safe % 60000) / 1000);
  const rem = safe % 1000;
  const pad2 = (n) => String(n).padStart(2, '0');
  const pad3 = (n) => String(n).padStart(3, '0');
  const sep = isVtt ? '.' : ',';
  return `${pad2(h)}:${pad2(m)}:${pad2(s)}${sep}${pad3(rem)}`;
}

export function buildSubtitleFile(entries, format = 'srt') {
  const isVtt = format === 'vtt';
  const out = isVtt ? ['WEBVTT', ''] : [];
  const list = Array.isArray(entries) ? entries : [];
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    const startMs = typeof e.offsetMs === 'number' ? Math.max(0, e.offsetMs) : i * 4000;
    const nextStart = (i + 1 < list.length && typeof list[i + 1].offsetMs === 'number')
      ? list[i + 1].offsetMs
      : startMs + 4000;
    const endMs = Math.max(startMs + 1500, Math.min(startMs + 6000, nextStart - 100 > startMs + 1000 ? nextStart - 100 : startMs + 4000));
    if (!isVtt) out.push(String(i + 1));
    out.push(`${formatCueTime(startMs, isVtt)} --> ${formatCueTime(endMs, isVtt)}`);
    const speaker = String(e.speaker || 'Speaker').replace(/\r?\n/g, ' ');
    const orig = String(e.originalText || '').replace(/\r?\n/g, ' ').trim();
    const trans = String(e.translatedText || '').replace(/\r?\n/g, ' ').trim();
    out.push(`${speaker}: ${orig}`);
    if (trans && trans !== orig) out.push(trans);
    out.push('');
  }
  return out.join('\n');
}

function roomRemainingMs(info, now = Date.now()) {
  if (!info) return 0;
  const limitMin = Number(info.durationLimitMinutes) || 15;
  return (info.createdAt || now) + limitMin * 60 * 1000 - now;
}

export class RoomHub {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.provisionalLatencies = [];
    this.finalLatencies = [];
    this.rateBuckets = new Map();
  }

  async getRoomInfo() {
    return (await this.state.storage.get('roomInfo')) || null;
  }

  async getTranscript() {
    const meta = await this.state.storage.get('tr_meta');
    if (meta && typeof meta.pages === 'number') {
      const out = [];
      for (let i = 0; i < meta.pages; i++) {
        const page = await this.state.storage.get(`tr_p:${i}`);
        if (Array.isArray(page)) out.push(...page);
      }
      return out;
    }
    return (await this.state.storage.get('transcript')) || [];
  }

  async getTranscriptRecent(maxCount = 5) {
    const meta = await this.state.storage.get('tr_meta');
    if (meta && typeof meta.pages === 'number') {
      if (meta.pages === 0) return [];
      const out = [];
      for (let p = meta.pages - 1; p >= 0 && out.length < maxCount; p--) {
        const page = await this.state.storage.get(`tr_p:${p}`);
        if (Array.isArray(page) && page.length) {
          out.unshift(...page);
        }
      }
      return out.slice(-maxCount);
    }
    const legacy = (await this.state.storage.get('transcript')) || [];
    return legacy.slice(-maxCount);
  }

  async getTranscriptCount() {
    const meta = await this.state.storage.get('tr_meta');
    if (meta && typeof meta.total === 'number') return meta.total;
    const legacy = await this.state.storage.get('transcript');
    return Array.isArray(legacy) ? legacy.length : 0;
  }

  async appendTranscriptEntry(entry) {
    let meta = await this.state.storage.get('tr_meta');
    if (!meta || typeof meta.pages !== 'number') {
      const legacy = await this.state.storage.get('transcript');
      meta = { pages: 0, total: 0 };
      if (Array.isArray(legacy) && legacy.length) {
        for (let i = 0; i < legacy.length; i += TRANSCRIPT_PAGE_SIZE) {
          await this.state.storage.put(`tr_p:${meta.pages}`, legacy.slice(i, i + TRANSCRIPT_PAGE_SIZE));
          meta.pages++;
        }
        meta.total = legacy.length;
        await this.state.storage.delete('transcript');
      }
    }

    // Khử trùng lặp utteranceId trên 2 trang cuối (khi chốt lại câu đang hiển thị)
    if (entry.utteranceId && meta.pages > 0) {
      const startPage = Math.max(0, meta.pages - 2);
      for (let p = meta.pages - 1; p >= startPage; p--) {
        const page = await this.state.storage.get(`tr_p:${p}`);
        if (!Array.isArray(page)) continue;
        const filtered = page.filter((e) => e.utteranceId !== entry.utteranceId);
        if (filtered.length !== page.length) {
          await this.state.storage.put(`tr_p:${p}`, filtered);
          meta.total = Math.max(0, meta.total - (page.length - filtered.length));
          break;
        }
      }
    }

    if (meta.pages > 0) {
      const lastIdx = meta.pages - 1;
      const lastPage = (await this.state.storage.get(`tr_p:${lastIdx}`)) || [];
      if (lastPage.length < TRANSCRIPT_PAGE_SIZE) {
        lastPage.push(entry);
        await this.state.storage.put(`tr_p:${lastIdx}`, lastPage);
      } else {
        await this.state.storage.put(`tr_p:${meta.pages}`, [entry]);
        meta.pages++;
      }
    } else {
      await this.state.storage.put('tr_p:0', [entry]);
      meta.pages = 1;
    }
    meta.total++;
    await this.state.storage.put('tr_meta', meta);
  }

  async scheduleAlarmAt(timestampMs) {
    if (!timestampMs || !this.state?.storage || typeof this.state.storage.setAlarm !== 'function') return;
    try {
      await this.state.storage.setAlarm(Math.max(Date.now() + 1000, Number(timestampMs)));
    } catch (_) {}
  }

  async removeFromLobby(code) {
    if (!code || !this.env?.ROOM_HUB) return;
    try {
      const lobby = this.env.ROOM_HUB.get(this.env.ROOM_HUB.idFromName('__LOBBY__'));
      await lobby.fetch('https://room/lobby-remove', {
        method: 'POST',
        body: JSON.stringify({ code }),
      });
    } catch (_) {}
  }

  async alarm() {
    const info = await this.getRoomInfo();
    if (!info) return;
    const now = Date.now();
    if (info.active) {
      const rem = roomRemainingMs(info, now);
      if (rem <= 0) {
        const closed = { ...info, active: false, closedAt: now };
        await this.state.storage.put('roomInfo', closed);
        this.broadcast({ type: 'room-expired', message: `Phòng ${info.code || ''} đã hết thời lượng ${info.durationLimitMinutes || 15} phút theo gói.` });
        await this.removeFromLobby(info.code);
        await this.scheduleAlarmAt(now + CLEANUP_AFTER_CLOSE_MS);
      } else {
        await this.scheduleAlarmAt(now + rem);
      }
      return;
    }
    const closedAt = info.closedAt || info.createdAt || 0;
    if (closedAt + CLEANUP_AFTER_CLOSE_MS <= now) {
      if (typeof this.state.storage.deleteAll === 'function') {
        await this.state.storage.deleteAll();
      } else {
        const meta = await this.state.storage.get('tr_meta');
        if (meta && typeof meta.pages === 'number') {
          for (let i = 0; i < meta.pages; i++) {
            await this.state.storage.delete(`tr_p:${i}`);
          }
        }
        for (const k of ['roomInfo', 'transcript', 'tr_meta', 'joinTokens', 'chatTurns', 'lastSummary']) {
          await this.state.storage.delete(k);
        }
      }
    } else {
      await this.scheduleAlarmAt(closedAt + CLEANUP_AFTER_CLOSE_MS);
    }
  }

  getRecipientLanguages() {
    const langs = new Set();
    for (const ws of this.activeSockets()) {
      try {
        const att = typeof ws.deserializeAttachment === 'function' ? ws.deserializeAttachment() : null;
        if (att && att.preferredLang) langs.add(normalizeLang(att.preferredLang));
      } catch (_) {}
    }
    return Array.from(langs);
  }

  computeMetrics() {
    const avg = (arr) => (arr.length ? Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 10) / 10 : 0);
    const exceed = (arr, limit) => (arr.length ? Math.round((arr.filter((v) => v > limit).length / arr.length) * 1000) / 10 : 0);
    const percentile = (arr, p) => {
      if (!arr.length) return 0;
      const sorted = arr.slice().sort((a, b) => a - b);
      const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
      return Math.round(sorted[idx] * 10) / 10;
    };
    return {
      provisionalCount: this.provisionalLatencies.length,
      avgProvisionalMs: avg(this.provisionalLatencies),
      p50ProvisionalMs: percentile(this.provisionalLatencies, 50),
      p95ProvisionalMs: percentile(this.provisionalLatencies, 95),
      provisionalExceedRatePct: exceed(this.provisionalLatencies, PROVISIONAL_TARGET_MS),
      finalCount: this.finalLatencies.length,
      avgFinalMs: avg(this.finalLatencies),
      p50FinalMs: percentile(this.finalLatencies, 50),
      p95FinalMs: percentile(this.finalLatencies, 95),
      finalExceedRatePct: exceed(this.finalLatencies, FINAL_TARGET_MS),
    };
  }

  broadcast(payload) {
    const msg = JSON.stringify(payload);
    for (const ws of this.state.getWebSockets()) {
      try { ws.send(msg); } catch (_) {}
    }
  }

  activeSockets(excludeWs = null) {
    return this.state.getWebSockets().filter((s) => s !== excludeWs && (typeof s.readyState !== 'number' || s.readyState === 1));
  }

  async syncLobbyCount(excludeWs = null) {
    const info = await this.getRoomInfo();
    if (!info || !info.code) return;
    try {
      const lobby = this.env.ROOM_HUB.get(this.env.ROOM_HUB.idFromName('__LOBBY__'));
      await lobby.fetch('https://room/lobby-count', {
        method: 'POST',
        body: JSON.stringify({ code: info.code, participants: this.activeSockets(excludeWs).length }),
      });
    } catch (_) {}
  }

  async broadcastPresence(excludeWs = null) {
    const info = await this.getRoomInfo();
    const maxP = info ? maxParticipantsForPlan(info.plan) : MAX_PARTICIPANTS;
    const count = this.activeSockets(excludeWs).length;
    this.broadcast({ type: 'presence', participants: count, maxParticipants: maxP });
    const syncPromise = this.syncLobbyCount(excludeWs);
    if (this.state && typeof this.state.waitUntil === 'function') {
      this.state.waitUntil(syncPromise);
    }
  }

  webSocketMessage(ws, message) {
    if (message === 'ping') {
      try { ws.send(JSON.stringify({ type: 'pong' })); } catch (_) {}
      return;
    }
    const rawMsg = String(message || '');
    if (rawMsg.length > 64 * 1024) return;
    try {
      const data = JSON.parse(rawMsg);
      if (data && data.type === 'peer-lang' && data.lang) {
        if (typeof ws.serializeAttachment === 'function') {
          try {
            const prev = typeof ws.deserializeAttachment === 'function' ? (ws.deserializeAttachment() || {}) : {};
            ws.serializeAttachment({ ...prev, preferredLang: normalizeLang(data.lang) });
          } catch (_) {}
        }
        return;
      }
      if (data && typeof data.type === 'string' && (data.type.startsWith('rtc-') || data.type === 'peer-info')) {
        const raw = JSON.stringify(data);
        for (const peer of this.state.getWebSockets()) {
          if (peer !== ws) {
            try { peer.send(raw); } catch (_) {}
          }
        }
      }
    } catch (_) {}
  }

  webSocketClose(ws) { this.broadcastPresence(ws); }
  webSocketError(ws) { this.broadcastPresence(ws); }

  // ---- Token vào phòng (cấp sau khi nhập đúng mật khẩu hoặc cho chủ phòng) ----

  async issueJoinToken() {
    const token = randomToken(18);
    const now = Date.now();
    const tokens = (await this.state.storage.get('joinTokens')) || {};
    for (const [t, exp] of Object.entries(tokens)) {
      if (exp < now) delete tokens[t];
    }
    tokens[token] = now + JOIN_TOKEN_TTL_MS;
    await this.state.storage.put('joinTokens', tokens);
    return token;
  }

  async isValidJoinToken(info, token) {
    if (!token) return false;
    if (info?.hostToken && safeEqual(token, info.hostToken)) return true;
    const tokens = (await this.state.storage.get('joinTokens')) || {};
    const exp = tokens[token];
    return Boolean(exp && exp > Date.now());
  }

  /** Mọi phòng (kể cả phòng công khai) đều yêu cầu token của chủ phòng hoặc người tham gia hợp lệ để đọc/ghi nội dung. */
  async denyWithoutAccess(info, url) {
    if (!info) return jsonResponse({ error: 'Phòng không tồn tại.' }, 404);
    if (await this.isValidJoinToken(info, url.searchParams.get('token'))) return null;
    return jsonResponse({ ok: false, error: 'Cần xác thực người tham gia phòng (token hợp lệ) để truy cập nội dung này.' }, 401);
  }

  async checkRoomPassword(info, provided) {
    if (!info?.hasPassword) return true;
    if (!provided) return false;
    if (info.passwordHash && info.passwordSalt) {
      const { hash } = await hashRoomPassword(provided, info.passwordSalt);
      return safeEqual(hash, info.passwordHash);
    }
    // Tương thích phòng cũ tạo trước khi có băm mật khẩu
    return Boolean(info.password) && safeEqual(provided, info.password);
  }

  // ---- Bộ đếm rate limit (cửa sổ cố định 60 giây, lưu trong bộ nhớ instance) ----

  handleRate(body) {
    const bucket = String(body.bucket || 'default');
    const limit = Math.max(1, Number(body.limit) || 30);
    const now = Date.now();
    const cur = this.rateBuckets.get(bucket);
    if (!cur || now - cur.windowStart >= 60000) {
      this.rateBuckets.set(bucket, { windowStart: now, count: 1 });
      return { allowed: true, remaining: limit - 1, retryAfter: 0 };
    }
    if (cur.count >= limit) {
      return { allowed: false, remaining: 0, retryAfter: Math.ceil((cur.windowStart + 60000 - now) / 1000) };
    }
    cur.count++;
    return { allowed: true, remaining: limit - cur.count, retryAfter: 0 };
  }

  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (path === '/rate' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      return jsonResponse(this.handleRate(body));
    }
    if (path === '/daily-quota' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const action = String(body.action || 'chat');
      const limit = Math.max(1, Number(body.limit) || 40);
      const dayKey = new Date().toISOString().slice(0, 10);
      const key = `dq:${action}:${dayKey}`;
      const used = (await this.state.storage.get(key)) || 0;
      if (used >= limit) {
        return jsonResponse({ allowed: false, used, remaining: 0, limit });
      }
      await this.state.storage.put(key, used + 1);
      return jsonResponse({ allowed: true, used: used + 1, remaining: limit - (used + 1), limit });
    }
    if (path.startsWith('/lobby-')) return handleLobby(this, request, path);
    if (path.startsWith('/acct-')) return handleAccountStore(this, request, path);
    if (path.startsWith('/bill-')) return handleBillingStore(this, request, path);

    // ---- WebSocket vào phòng (luôn yêu cầu token hợp lệ cho mọi phòng) ----
    if (request.headers.get('Upgrade') === 'websocket') {
      const info = await this.getRoomInfo();
      if (!info || !info.active) {
        return jsonResponse({ error: 'Phòng không tồn tại hoặc đã đóng.' }, 404);
      }
      if (roomRemainingMs(info) <= 0) {
        return jsonResponse({ error: 'Phòng này đã hết thời lượng họp.' }, 410);
      }
      const wsToken = url.searchParams.get('token') || '';
      if (!(await this.isValidJoinToken(info, wsToken))) {
        return jsonResponse({ error: 'Cần xác thực người tham gia phòng (token hợp lệ) trước khi kết nối WebSocket.' }, 401);
      }
      const isHostSocket = Boolean(info.hostToken && safeEqual(wsToken, info.hostToken));
      const maxP = maxParticipantsForPlan(info.plan);
      if (!isHostSocket && this.activeSockets().length >= maxP) {
        return jsonResponse({ error: `Phòng đã đầy (tối đa ${maxP} người theo gói ${info.plan || 'free'}).` }, 403);
      }
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      const wsLang = url.searchParams.get('lang') ? normalizeLang(url.searchParams.get('lang')) : '';
      this.state.acceptWebSocket(server, [isHostSocket ? 'host' : 'guest']);
      if (typeof server.serializeAttachment === 'function') {
        try { server.serializeAttachment({ isHost: isHostSocket, preferredLang: wsLang }); } catch (_) {}
      }
      this.broadcastPresence();
      return new Response(null, { status: 101, webSocket: client });
    }

    if (path === '/recipient-langs' && request.method === 'GET') {
      return jsonResponse({ languages: this.getRecipientLanguages() });
    }

    if (path === '/init' && request.method === 'POST') {
      const body = await request.json();
      const pwd = String(body.password || '').trim();
      const plan = normalizePlan(body.plan);
      const durationLimitMinutes = resolveDurationMinutes(plan, body.durationLimitMinutes);
      const hostToken = randomToken(18);
      let passwordHash = '';
      let passwordSalt = '';
      if (pwd) {
        const hashed = await hashRoomPassword(pwd);
        passwordHash = hashed.hash;
        passwordSalt = hashed.salt;
      }
      const roomInfo = {
        code: normalizeCode(body.code),
        language: body.language || 'Tiếng Việt',
        hostName: String(body.hostName || '').trim().slice(0, 40) || 'Chủ phòng',
        hostEmail: body.hostEmail || '',
        hasPassword: Boolean(pwd),
        passwordHash,
        passwordSalt,
        hostToken,
        locked: false,
        plan,
        durationLimitMinutes,
        maxParticipants: maxParticipantsForPlan(plan),
        createdAt: Date.now(),
        active: true,
      };
      await this.state.storage.put('roomInfo', roomInfo);
      await this.scheduleAlarmAt(roomInfo.createdAt + roomInfo.durationLimitMinutes * 60 * 1000);
      return jsonResponse({
        code: roomInfo.code,
        language: roomInfo.language,
        hostName: roomInfo.hostName,
        hasPassword: roomInfo.hasPassword,
        locked: false,
        plan: roomInfo.plan,
        durationLimitMinutes: roomInfo.durationLimitMinutes,
        maxParticipants: roomInfo.maxParticipants,
        createdAt: roomInfo.createdAt,
        hostToken,
      });
    }

    if (path === '/moderate' && request.method === 'POST') {
      const info = await this.getRoomInfo();
      if (!info || !info.active) return jsonResponse({ error: 'Phòng không tồn tại.' }, 404);
      const token = url.searchParams.get('token') || '';
      if (!info.hostToken || !safeEqual(token, info.hostToken)) {
        return jsonResponse({ error: 'Chỉ chủ phòng mới có quyền điều phối phòng họp.' }, 403);
      }
      const body = await request.json().catch(() => ({}));
      const action = String(body.action || '').trim();
      if (action === 'lock' || action === 'unlock') {
        const locked = action === 'lock';
        await this.state.storage.put('roomInfo', { ...info, locked });
        this.broadcast({ type: 'room-lock', locked });
        return jsonResponse({ ok: true, locked });
      }
      if (action === 'mute-all') {
        this.broadcast({ type: 'host-mute', by: info.hostName });
        return jsonResponse({ ok: true, action: 'mute-all' });
      }
      if (action === 'kick') {
        await this.state.storage.put('joinTokens', {});
        this.broadcast({ type: 'host-kick', by: info.hostName });
        for (const ws of this.state.getWebSockets()) {
          let wsIsHost = false;
          try {
            const att = typeof ws.deserializeAttachment === 'function' ? ws.deserializeAttachment() : null;
            wsIsHost = Boolean(att && att.isHost);
          } catch (_) {}
          if (!wsIsHost) {
            try { ws.close(4001, 'kicked-by-host'); } catch (_) {}
          }
        }
        return jsonResponse({ ok: true, action: 'kick' });
      }
      return jsonResponse({ error: 'Hành động điều phối không hợp lệ.' }, 400);
    }

    if (path === '/upgrade' && request.method === 'POST') {
      const info = await this.getRoomInfo();
      if (!info || !info.active) return jsonResponse({ ok: false, error: 'Phòng không tồn tại.' }, 404);
      const token = url.searchParams.get('token') || request.headers.get('x-room-token') || '';
      if (!info.hostToken || !safeEqual(token, info.hostToken)) {
        return jsonResponse({ ok: false, error: 'Chỉ chủ phòng mới có quyền nâng cấp gói phòng họp.' }, 403);
      }
      const body = await request.json().catch(() => ({}));
      const plan = normalizePlan(body.plan);
      const durationLimitMinutes = resolveDurationMinutes(plan, body.durationLimitMinutes);
      if (durationLimitMinutes < (Number(info.durationLimitMinutes) || 15)) {
        return jsonResponse({ ok: false, error: 'Gói mới phải có thời lượng lớn hơn gói hiện tại của phòng.' }, 400);
      }
      const maxParticipants = maxParticipantsForPlan(plan);
      const updated = { ...info, plan, durationLimitMinutes, maxParticipants };
      await this.state.storage.put('roomInfo', updated);
      await this.scheduleAlarmAt((info.createdAt || Date.now()) + durationLimitMinutes * 60 * 1000);
      this.broadcast({ type: 'plan-upgraded', plan, durationLimitMinutes, maxParticipants, createdAt: info.createdAt, serverNow: Date.now() });
      return jsonResponse({ ok: true, plan, durationLimitMinutes, maxParticipants, createdAt: info.createdAt, serverNow: Date.now() });
    }

    if (path === '/verify' && request.method === 'POST') {
      const info = await this.getRoomInfo();
      if (!info || !info.active) {
        return jsonResponse({ ok: false, error: 'Phòng không tồn tại hoặc đã đóng.' }, 404);
      }
      const body = await request.json().catch(() => ({}));
      const callerToken = request.headers.get('x-room-token') || String(body.token || '').trim();
      const isHostRejoin = Boolean(info.hostToken && callerToken && safeEqual(info.hostToken, callerToken));
      if (info.locked && !isHostRejoin) {
        return jsonResponse({ ok: false, locked: true, error: 'Phòng này đã được chủ phòng khóa, không nhận thêm thành viên.' }, 403);
      }
      if (roomRemainingMs(info) <= 0) {
        return jsonResponse({ ok: false, expired: true, error: 'Phòng này đã hết thời lượng họp.' }, 410);
      }
      const maxP = maxParticipantsForPlan(info.plan);
      if (!isHostRejoin && this.activeSockets().length >= maxP) {
        return jsonResponse({ ok: false, full: true, error: `Phòng này đã đủ ${maxP}/${maxP} người tham gia.` }, 409);
      }
      if (isHostRejoin) {
        return jsonResponse({ ok: true, language: info.language, token: info.hostToken, isHost: true });
      }
      const provided = String(body.password || '').trim();
      if (!(await this.checkRoomPassword(info, provided))) {
        return jsonResponse({ ok: false, hasPassword: true, error: 'Mật khẩu phòng không đúng.' }, 401);
      }
      const token = await this.issueJoinToken();
      return jsonResponse({ ok: true, language: info.language, token });
    }

    if (path === '/guard') {
      // Router gọi trước khi tốn tài nguyên AI: phòng còn tồn tại, còn thời lượng và người gọi có quyền không?
      const info = await this.getRoomInfo();
      if (!info || !info.active) return jsonResponse({ ok: false, error: 'Phòng không tồn tại hoặc đã đóng.' }, 404);
      const denied = await this.denyWithoutAccess(info, url);
      if (denied) return denied;
      if (roomRemainingMs(info) <= 0) {
        return jsonResponse({ ok: false, expired: true, error: `Phòng đã hết thời lượng ${info.durationLimitMinutes} phút. Hãy nâng cấp gói để gia hạn.` }, 403);
      }
      const recent = await this.getTranscriptRecent(5);
      const recentContext = recent.map((e) => ({
        speaker: e.speaker,
        sourceLang: e.sourceLang,
        targetLang: e.targetLang,
        originalText: e.originalText,
        translatedText: e.translatedText,
      }));
      return jsonResponse({ ok: true, recentContext });
    }

    if (path === '/status') {
      const info = await this.getRoomInfo();
      const transcriptCount = await this.getTranscriptCount();
      const chatTurns = (await this.state.storage.get('chatTurns')) || 0;
      const count = this.activeSockets().length;
      const now = Date.now();
      const remainingMs = roomRemainingMs(info, now);
      const callerTok = url.searchParams.get('token') || request.headers.get('x-room-token') || '';
      const callerIsHost = Boolean(info?.hostToken && callerTok && safeEqual(info.hostToken, callerTok));
      return jsonResponse({
        exists: Boolean(info && info.active),
        roomCode: info?.code || '',
        language: info?.language || 'Tiếng Việt',
        hostName: info?.hostName || '',
        isHost: callerIsHost,
        hasPassword: Boolean(info?.hasPassword),
        locked: Boolean(info?.locked),
        plan: info?.plan || 'free',
        durationLimitMinutes: info?.durationLimitMinutes || 15,
        remainingSeconds: Math.max(0, Math.ceil(remainingMs / 1000)),
        expired: Boolean(info) && remainingMs <= 0,
        serverNow: now,
        participants: count,
        maxParticipants: info ? maxParticipantsForPlan(info.plan) : MAX_PARTICIPANTS,
        isFull: count >= (info ? maxParticipantsForPlan(info.plan) : MAX_PARTICIPANTS),
        transcriptCount,
        remainingChatTurns: Math.max(0, MAX_CHAT_TURNS - chatTurns),
        cloudAsrEnabled: Boolean(this.env.OPENAI_API_KEY),
        dailyEnabled: Boolean(this.env.DAILY_API_KEY),
        createdAt: info?.createdAt || 0,
        metrics: this.computeMetrics(),
      });
    }

    if (path === '/metrics') {
      const info = await this.getRoomInfo();
      const denied = await this.denyWithoutAccess(info, url);
      if (denied) return denied;
      return jsonResponse(this.computeMetrics());
    }

    if (path === '/broadcast' && request.method === 'POST') {
      const info = await this.getRoomInfo();
      if (!info || !info.active || roomRemainingMs(info) <= 0) {
        return jsonResponse({ error: 'Phòng đã hết thời lượng hoặc đã đóng.' }, 403);
      }
      const event = await request.json();
      if (typeof event.latencyMs === 'number' && event.latencyMs >= 0) {
        if (event.provisional) {
          this.provisionalLatencies.push(event.latencyMs);
          if (this.provisionalLatencies.length > 200) this.provisionalLatencies.shift();
        } else {
          this.finalLatencies.push(event.latencyMs);
          if (this.finalLatencies.length > 200) this.finalLatencies.shift();
        }
      }
      if (!event.provisional && event.originalText) {
        const offsetMs = typeof event.offsetMs === 'number'
          ? Math.max(0, event.offsetMs)
          : Math.max(0, Date.now() - (info.createdAt || Date.now()));
        const targetLang = event.targetLang || 'ja';
        const translations = (event.translations && typeof event.translations === 'object')
          ? event.translations
          : { [targetLang]: event.translatedText || '' };
        await this.appendTranscriptEntry({
          utteranceId: String(event.utteranceId || '').slice(0, 64),
          time: event.time || nowTimeStr(),
          offsetMs,
          speaker: sanitizeUserName(event.speaker, 'Bạn'),
          sourceLang: event.sourceLang || 'vi',
          targetLang,
          originalText: String(event.originalText).slice(0, INPUT_LIMITS.MAX_UTTERANCE_CHARS),
          translatedText: String(event.translatedText || '').slice(0, 1200),
          translations,
        });
      }
      this.broadcast({ type: 'subtitle', ...event });
      return jsonResponse(event);
    }

    if (path === '/transcript') {
      const info = await this.getRoomInfo();
      const denied = await this.denyWithoutAccess(info, url);
      if (denied) return denied;
      const entries = await this.getTranscript();
      return jsonResponse({ roomCode: info?.code || '', entries });
    }

    if (path === '/transcript.txt') {
      const info = await this.getRoomInfo();
      const denied = await this.denyWithoutAccess(info, url);
      if (denied) return denied;
      const code = info?.code || 'ROOM';
      const entries = await this.getTranscript();
      const lines = [
        '==================================================',
        'JP-VN TRANSLATE · BẢN GHI HỘI THOẠI SONG NGỮ',
        `Mã phòng: ${code}`,
        `Tổng số câu: ${entries.length}`,
        '==================================================',
        '',
      ];
      if (!entries.length) {
        lines.push('(Chưa có câu hội thoại nào được ghi nhận trong phòng này.)');
      } else {
        for (const e of entries) {
          lines.push(`[${e.time}] ${e.speaker} (${e.sourceLang.toUpperCase()} -> ${e.targetLang.toUpperCase()})`);
          lines.push(`  Gốc : ${e.originalText}`);
          lines.push(`  Dịch: ${e.translatedText}`);
          lines.push('');
        }
      }
      return new Response(lines.join('\n'), {
        headers: {
          'content-type': 'text/plain; charset=utf-8',
          'content-disposition': `attachment; filename="transcript-${code}.txt"`,
        },
      });
    }

    if (path === '/transcript.srt' || path === '/transcript.vtt') {
      const info = await this.getRoomInfo();
      const denied = await this.denyWithoutAccess(info, url);
      if (denied) return denied;
      const code = info?.code || 'ROOM';
      const isVtt = path.endsWith('.vtt');
      const entries = await this.getTranscript();
      const body = buildSubtitleFile(entries, isVtt ? 'vtt' : 'srt');
      return new Response(body, {
        headers: {
          'content-type': isVtt ? 'text/vtt; charset=utf-8' : 'application/x-subrip; charset=utf-8',
          'content-disposition': `attachment; filename="subtitles-${code}.${isVtt ? 'vtt' : 'srt'}"`,
        },
      });
    }

    if (path === '/chat' && request.method === 'POST') {
      const info = await this.getRoomInfo();
      const denied = await this.denyWithoutAccess(info, url);
      if (denied) return denied;
      const body = await request.json().catch(() => ({}));
      const vQ = validateAiText(body.question, INPUT_LIMITS.MAX_CHAT_CHARS, 'Câu hỏi');
      const focus = String(body.focusSentence || '').trim().slice(0, INPUT_LIMITS.MAX_UTTERANCE_CHARS);
      const usedNow = (await this.state.storage.get('chatTurns')) || 0;
      const base = { usedTurns: usedNow, remainingTurns: Math.max(0, MAX_CHAT_TURNS - usedNow) };

      if (!info || roomRemainingMs(info) <= 0) {
        return jsonResponse({
          ...base, allowed: false,
          answerVi: 'Phòng đã hết thời lượng họp nên trợ lý tạm dừng. Hãy nâng cấp gói để tiếp tục.',
          answerJa: 'ミーティング時間が終了したため、アシスタントは停止しています。',
          provider: 'time-limit', notice: 'Hết thời lượng phòng',
        });
      }
      if (!vQ.ok) {
        return jsonResponse({ ...base, allowed: false, answerVi: vQ.error, answerJa: '質問内容を確認してください。', provider: 'validation', notice: 'Câu hỏi không hợp lệ' });
      }
      const q = vQ.text;
      if (BLOCKED_CONTENT.test(q) || (focus && BLOCKED_CONTENT.test(focus))) {
        return jsonResponse({
          ...base, allowed: false,
          answerVi: 'Nội dung này không nằm trong phạm vi hỗ trợ học ngôn ngữ của trợ lý.',
          answerJa: 'この内容は言語学習サポートの対象外のため回答できません。',
          provider: 'content-filter', notice: 'Đã chặn bởi bộ lọc nội dung',
        });
      }
      if (usedNow >= MAX_CHAT_TURNS) {
        return jsonResponse({
          allowed: false,
          answerVi: `Phòng này đã dùng hết ${MAX_CHAT_TURNS} lượt hỏi đáp trợ lý.`,
          answerJa: `このルームのチャットボット利用回数上限（${MAX_CHAT_TURNS}回）に達しました。`,
          usedTurns: MAX_CHAT_TURNS, remainingTurns: 0, provider: 'rate-limit', notice: 'Đã đạt giới hạn lượt',
        });
      }

      const nextUsed = usedNow + 1;
      await this.state.storage.put('chatTurns', nextUsed);
      const recent = await this.getTranscriptRecent(8);
      const reply = await askBilingualBot(q, focus, recent, nextUsed, Math.max(0, MAX_CHAT_TURNS - nextUsed), this.env);
      return jsonResponse(reply);
    }

    if (path === '/summary' && request.method === 'POST') {
      const info = await this.getRoomInfo();
      const denied = await this.denyWithoutAccess(info, url);
      if (denied) return denied;
      const entries = await this.getTranscript();
      const summary = await generateMeetingSummary(info.code, entries, this.env);
      await this.state.storage.put('lastSummary', summary);
      return jsonResponse(summary);
    }

    if (path === '/admin-close' && request.method === 'POST') {
      const info = await this.getRoomInfo();
      if (info) {
        const now = Date.now();
        await this.state.storage.put('roomInfo', { ...info, active: false, closedAt: now });
        await this.scheduleAlarmAt(now + CLEANUP_AFTER_CLOSE_MS);
      }
      this.broadcast({ type: 'room-closed', byAdmin: true, message: 'Phòng họp đã được quản trị viên đóng.' });
      for (const ws of this.state.getWebSockets()) {
        try { ws.close(1000, 'admin-closed'); } catch (_) {}
      }
      return jsonResponse({ ok: true, closed: true, code: info?.code || '' });
    }

    if (path === '/leave' && request.method === 'POST') {
      const info = await this.getRoomInfo();
      const body = await request.json().catch(() => ({}));
      const token = url.searchParams.get('token') || request.headers.get('x-room-token') || '';
      if (!info || !(await this.isValidJoinToken(info, token))) {
        return jsonResponse({ error: 'Cần xác thực người tham gia phòng để rời hoặc đóng phòng.' }, 401);
      }
      const createdAt = info?.createdAt || Date.now();
      const seconds = Math.max(1, Math.floor((Date.now() - createdAt) / 1000));
      const transcriptCount = await this.getTranscriptCount();
      const isHostClose = Boolean(body?.closeRoom && info?.hostToken && safeEqual(info.hostToken, token));
      const keepOpen = Boolean(body?.keepOpen);
      let closed = false;
      // Chỉ đóng phòng nếu chủ phòng xác nhận đóng, hoặc không còn ai kết nối (activeSockets === 0)
      if (info && (isHostClose || (!keepOpen && this.activeSockets().length === 0))) {
        const now = Date.now();
        await this.state.storage.put('roomInfo', { ...info, active: false, closedAt: now });
        await this.scheduleAlarmAt(now + CLEANUP_AFTER_CLOSE_MS);
        closed = true;
        if (isHostClose) {
          this.broadcast({ type: 'room-closed', message: 'Chủ phòng đã đóng phòng họp này.' });
        }
      } else {
        await this.syncLobbyCount();
      }
      return jsonResponse({ durationSeconds: seconds, transcriptCount, closed });
    }

    return jsonResponse({ error: 'Not found' }, 404);
  }
}
