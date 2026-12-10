// JP-VN Translate · Cloudflare Worker + Durable Object (RoomHub)
// Chạy miễn phí 24/7 trên *.workers.dev với WebSocket realtime, Daily Video, Whisper & MyMemory

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PROVISIONAL_TARGET_MS = 2000;
const FINAL_TARGET_MS = 4000;

const OFFLINE_FALLBACK = {
  'xin chào': 'こんにちは',
  'cảm ơn': 'ありがとうございます',
  'tạm biệt': 'さようなら',
  'こんにちは': 'Xin chào',
  'ありがとうございます': 'Cảm ơn bạn rất nhiều',
  'よろしくお願いします': 'Rất mong được hợp tác với bạn',
};

function normalizeCode(code) {
  const clean = (code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (clean.length === 8) {
    return `${clean.slice(0, 4)}-${clean.slice(4)}`;
  }
  return (code || '').trim().toUpperCase();
}

function randomRoomCode() {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < 8; i++) {
    if (i === 4) out += '-';
    out += ALPHABET[bytes[i] % ALPHABET.length];
  }
  return out;
}

function normalizeLang(lang) {
  const l = (lang || '').trim().toLowerCase();
  if (l.startsWith('ja') || l.includes('jp') || l.includes('日本')) return 'ja';
  return 'vi';
}

function detectLang(text, fallback) {
  if (!text || !text.trim()) return normalizeLang(fallback);
  let jp = 0;
  let latin = 0;
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    if ((code >= 0x3040 && code <= 0x309f) || (code >= 0x30a0 && code <= 0x30ff) || (code >= 0x4e00 && code <= 0x9fff)) {
      jp++;
    } else if (/[A-Za-zÀ-ỹ]/.test(ch)) {
      latin++;
    }
  }
  if (jp > 0 && jp >= latin / 3) return 'ja';
  if (latin > 0) return 'vi';
  return normalizeLang(fallback);
}

function oppositeLang(lang) {
  return normalizeLang(lang) === 'ja' ? 'vi' : 'ja';
}

function nowTimeStr() {
  return new Date().toTimeString().slice(0, 8);
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

async function translateText(text, sourceLang, targetLang, env) {
  const start = Date.now();
  const src = normalizeLang(sourceLang);
  const dst = targetLang ? normalizeLang(targetLang) : oppositeLang(src);
  if (!text || !text.trim()) {
    return { translatedText: '', sourceLang: src, targetLang: dst, provider: 'empty', latencyMs: 0 };
  }

  // 1. Ưu tiên OpenAI GPT-4o-mini nếu có secret OPENAI_API_KEY
  if (env.OPENAI_API_KEY) {
    try {
      const srcName = src === 'ja' ? 'Japanese' : 'Vietnamese';
      const dstName = dst === 'ja' ? 'Japanese' : 'Vietnamese';
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${env.OPENAI_API_KEY}`,
        },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          temperature: 0.2,
          messages: [
            {
              role: 'system',
              content: `You are a real-time conversational interpreter. Translate naturally from ${srcName} to ${dstName}. Return ONLY the translated sentence with no explanation.`,
            },
            { role: 'user', content: text.trim() },
          ],
        }),
      });
      if (res.ok) {
        const data = await res.json();
        const out = data?.choices?.[0]?.message?.content?.trim();
        if (out) {
          return { translatedText: out, sourceLang: src, targetLang: dst, provider: 'openai', latencyMs: Date.now() - start };
        }
      }
    } catch (_) {}
  }

  // 2. Dịch miễn phí qua MyMemory
  try {
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text.trim())}&langpair=${encodeURIComponent(`${src}|${dst}`)}`;
    const res = await fetch(url);
    if (res.ok) {
      const data = await res.json();
      const out = data?.responseData?.translatedText?.trim();
      if (out) {
        return { translatedText: out, sourceLang: src, targetLang: dst, provider: 'mymemory', latencyMs: Date.now() - start };
      }
    }
  } catch (_) {}

  // 3. Dự phòng cục bộ
  const fb = OFFLINE_FALLBACK[text.trim().toLowerCase()] || `[${dst.toUpperCase()}] ${text.trim()}`;
  return { translatedText: fb, sourceLang: src, targetLang: dst, provider: 'offline-fallback', latencyMs: Date.now() - start };
}

async function transcribeWithWhisper(audioBlob, filename, langHint, env) {
  if (!env.OPENAI_API_KEY) {
    return { ok: false, fallbackToBrowserAsr: true, message: 'Chưa cấu hình OPENAI_API_KEY. Đang dùng nhận dạng giọng nói trên trình duyệt.' };
  }
  const form = new FormData();
  form.append('file', audioBlob, filename || 'chunk.webm');
  form.append('model', 'whisper-1');
  form.append('response_format', 'verbose_json');

  const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
    method: 'POST',
    headers: { authorization: `Bearer ${env.OPENAI_API_KEY}` },
    body: form,
  });

  if (!res.ok) {
    return {
      ok: false,
      fallbackToBrowserAsr: true,
      warning: `Whisper API trả về lỗi ${res.status}. Đã tự chuyển sang nhận dạng giọng nói trên trình duyệt.`,
    };
  }

  const data = await res.json();
  const text = (data?.text || '').trim();
  const detected = text ? detectLang(text, data?.language || langHint) : normalizeLang(langHint);
  return { ok: true, text, detectedLang: detected, provider: 'openai-whisper' };
}

async function createDailySession(roomCode, env) {
  if (!env.DAILY_API_KEY) {
    return {
      enabled: false,
      roomUrl: '',
      token: '',
      message: 'Chưa cấu hình DAILY_API_KEY trong Cloudflare Secrets.',
    };
  }
  const dailyRoomName = `jpvn-${normalizeCode(roomCode).toLowerCase()}`;
  const exp = Math.floor(Date.now() / 1000) + 7200;
  const headers = {
    'content-type': 'application/json',
    authorization: `Bearer ${env.DAILY_API_KEY}`,
  };

  let roomUrl = '';
  const createRes = await fetch('https://api.daily.co/v1/rooms', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      name: dailyRoomName,
      privacy: 'private',
      properties: { exp, max_participants: 2, enable_chat: false },
    }),
  });

  if (createRes.ok) {
    const data = await createRes.json();
    roomUrl = data?.url || '';
  } else {
    const getRes = await fetch(`https://api.daily.co/v1/rooms/${dailyRoomName}`, { headers });
    if (getRes.ok) {
      const data = await getRes.json();
      roomUrl = data?.url || '';
    } else {
      const errText = await createRes.text();
      return { enabled: false, roomUrl: '', token: '', message: `Lỗi Daily API (${createRes.status}): ${errText.slice(0, 120)}` };
    }
  }

  const tokenRes = await fetch('https://api.daily.co/v1/meeting-tokens', {
    method: 'POST',
    headers,
    body: JSON.stringify({ properties: { room_name: dailyRoomName, exp } }),
  });
  const tokenData = tokenRes.ok ? await tokenRes.json() : {};

  return {
    enabled: true,
    roomUrl,
    token: tokenData?.token || '',
    message: 'Sẵn sàng kết nối Daily.',
  };
}

// Durable Object quản lý từng phòng họp (WebSocket realtime + trạng thái tồn tại + số người trong phòng)
export class RoomHub {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.provisionalLatencies = [];
    this.finalLatencies = [];
  }

  async getRoomInfo() {
    return (await this.state.storage.get('roomInfo')) || null;
  }

  computeMetrics() {
    const avg = (arr) => (arr.length ? Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 10) / 10 : 0);
    const exceed = (arr, limit) => (arr.length ? Math.round((arr.filter((v) => v > limit).length / arr.length) * 1000) / 10 : 0);
    return {
      provisionalCount: this.provisionalLatencies.length,
      avgProvisionalMs: avg(this.provisionalLatencies),
      provisionalExceedRatePct: exceed(this.provisionalLatencies, PROVISIONAL_TARGET_MS),
      finalCount: this.finalLatencies.length,
      avgFinalMs: avg(this.finalLatencies),
      finalExceedRatePct: exceed(this.finalLatencies, FINAL_TARGET_MS),
    };
  }

  broadcast(payload) {
    const msg = JSON.stringify(payload);
    for (const ws of this.state.getWebSockets()) {
      try {
        ws.send(msg);
      } catch (_) {}
    }
  }

  broadcastPresence() {
    const participants = this.state.getWebSockets().length;
    this.broadcast({ type: 'presence', participants });
  }

  webSocketMessage(ws, message) {
    if (message === 'ping') {
      try { ws.send(JSON.stringify({ type: 'pong' })); } catch (_) {}
      return;
    }
    // Chuyển tiếp tín hiệu WebRTC P2P (offer / answer / ice / ready) cho người còn lại trong phòng
    try {
      const data = JSON.parse(String(message));
      if (data && typeof data.type === 'string' && data.type.startsWith('rtc-')) {
        const raw = JSON.stringify(data);
        for (const peer of this.state.getWebSockets()) {
          if (peer !== ws) {
            try { peer.send(raw); } catch (_) {}
          }
        }
      }
    } catch (_) {}
  }

  webSocketClose() {
    this.broadcastPresence();
  }

  webSocketError() {
    this.broadcastPresence();
  }

  async fetch(request) {
    const url = new URL(request.url);

    // WebSocket realtime kết nối vào phòng
    if (request.headers.get('Upgrade') === 'websocket') {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.state.acceptWebSocket(server);
      this.broadcastPresence();
      return new Response(null, { status: 101, webSocket: client });
    }

    if (url.pathname.endsWith('/init') && request.method === 'POST') {
      const body = await request.json();
      const roomInfo = {
        code: normalizeCode(body.code),
        language: body.language || 'Tiếng Việt',
        createdAt: Date.now(),
        active: true,
      };
      await this.state.storage.put('roomInfo', roomInfo);
      return jsonResponse(roomInfo);
    }

    if (url.pathname.endsWith('/status')) {
      const info = await this.getRoomInfo();
      const exists = Boolean(info && info.active);
      return jsonResponse({
        exists,
        roomCode: info?.code || '',
        language: info?.language || 'Tiếng Việt',
        participants: this.state.getWebSockets().length,
        cloudAsrEnabled: Boolean(this.env.OPENAI_API_KEY),
        dailyEnabled: Boolean(this.env.DAILY_API_KEY),
        createdAt: info?.createdAt || 0,
        metrics: this.computeMetrics(),
      });
    }

    if (url.pathname.endsWith('/metrics')) {
      return jsonResponse(this.computeMetrics());
    }

    if (url.pathname.endsWith('/broadcast') && request.method === 'POST') {
      const event = await request.json();
      if (typeof event.latencyMs === 'number' && event.latencyMs >= 0) {
        if (event.provisional) this.provisionalLatencies.push(event.latencyMs);
        else this.finalLatencies.push(event.latencyMs);
      }
      this.broadcast({ type: 'subtitle', ...event });
      return jsonResponse(event);
    }

    if (url.pathname.endsWith('/leave') && request.method === 'POST') {
      const info = await this.getRoomInfo();
      const createdAt = info?.createdAt || Date.now();
      const seconds = Math.max(1, Math.floor((Date.now() - createdAt) / 1000));
      if (info && this.state.getWebSockets().length <= 1) {
        await this.state.storage.put('roomInfo', { ...info, active: false });
      }
      return jsonResponse({ durationSeconds: seconds });
    }

    return jsonResponse({ error: 'Not found' }, 404);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    // 1. Tạo phòng mới
    if (path === '/api/rooms' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const code = randomRoomCode();
      const language = body.language || 'Tiếng Việt';
      const stub = env.ROOM_HUB.get(env.ROOM_HUB.idFromName(code));
      await stub.fetch('https://room/init', {
        method: 'POST',
        body: JSON.stringify({ code, language }),
      });
      return jsonResponse({ code, language });
    }

    // 2. WebSocket kết nối phòng: /ws?room=XXXX-XXXX
    if (path === '/ws') {
      const code = normalizeCode(url.searchParams.get('room'));
      if (!code) return new Response('Missing room code', { status: 400 });
      const stub = env.ROOM_HUB.get(env.ROOM_HUB.idFromName(code));
      return stub.fetch(request);
    }

    // 3. Các API theo phòng: /api/rooms/{code}/...
    const match = path.match(/^\/api\/rooms\/([^/]+)\/([^/]+)$/);
    if (match) {
      const code = normalizeCode(decodeURIComponent(match[1]));
      const action = match[2];
      const stub = env.ROOM_HUB.get(env.ROOM_HUB.idFromName(code));

      if (action === 'status' && request.method === 'GET') {
        return stub.fetch('https://room/status');
      }

      if (action === 'metrics' && request.method === 'GET') {
        return stub.fetch('https://room/metrics');
      }

      if (action === 'daily' && request.method === 'GET') {
        const session = await createDailySession(code, env);
        return jsonResponse(session);
      }

      if (action === 'leave' && request.method === 'POST') {
        return stub.fetch('https://room/leave', { method: 'POST' });
      }

      if (action === 'utterance' && request.method === 'POST') {
        const start = Date.now();
        const req = await request.json();
        const text = (req.text || '').trim();
        if (!text) return jsonResponse({ error: 'Nội dung trống' }, 400);

        const src = detectLang(text, req.langHint);
        const dst = oppositeLang(src);
        const tr = await translateText(text, src, dst, env);
        const event = {
          utteranceId: req.utteranceId || crypto.randomUUID(),
          senderId: req.senderId || '',
          roomCode: code,
          speaker: req.speaker || 'Bạn',
          sourceLang: src,
          targetLang: dst,
          originalText: text,
          translatedText: tr.translatedText,
          provisional: Boolean(req.provisional),
          latencyMs: Math.max(1, Date.now() - start),
          provider: tr.provider,
          time: nowTimeStr(),
        };
        await stub.fetch('https://room/broadcast', {
          method: 'POST',
          body: JSON.stringify(event),
        });
        return jsonResponse(event);
      }

      if (action === 'audio' && request.method === 'POST') {
        const start = Date.now();
        const form = await request.formData();
        const audio = form.get('audio');
        const speaker = form.get('speaker') || 'Bạn';
        const senderId = form.get('senderId') || '';
        const langHint = form.get('langHint') || 'vi';
        const utteranceId = form.get('utteranceId') || crypto.randomUUID();

        if (!audio || typeof audio === 'string') {
          return jsonResponse({ error: 'Đoạn audio rỗng' }, 400);
        }

        const stt = await transcribeWithWhisper(audio, audio.name, langHint, env);
        if (!stt.ok) {
          return jsonResponse({ receivedBytes: audio.size, cloudAsrEnabled: false, ...stt });
        }
        if (!stt.text) {
          return jsonResponse({ status: 'silence' });
        }

        const dst = oppositeLang(stt.detectedLang);
        const tr = await translateText(stt.text, stt.detectedLang, dst, env);
        const event = {
          utteranceId,
          senderId,
          roomCode: code,
          speaker,
          sourceLang: stt.detectedLang,
          targetLang: dst,
          originalText: stt.text,
          translatedText: tr.translatedText,
          provisional: false,
          latencyMs: Math.max(1, Date.now() - start),
          provider: `${stt.provider}+${tr.provider}`,
          time: nowTimeStr(),
        };
        await stub.fetch('https://room/broadcast', {
          method: 'POST',
          body: JSON.stringify(event),
        });
        return jsonResponse(event);
      }
    }

    // 4. Phục vụ giao diện tĩnh từ ./public
    return env.ASSETS.fetch(request);
  },
};
