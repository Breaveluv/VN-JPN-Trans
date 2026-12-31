// JP-VN Translate · AI & Contract Evaluation Harness Runner
// Thiết kế theo kiến trúc evals của OpenWorker (JSONL dataset + zero-cost deterministic checks + score persistence + compare)
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  detectLang, isValidRoomCode, normalizeCode, readCookie, sanitizeUserName,
  validateAiText, BLOCKED_CONTENT, parseGlossary,
} from '../../cloudflare-worker/src/utils.js';
import {
  normalizeTone, translateSegmentWithGlossary, translateText, converseWithAi,
  normalizeSpokenInput, retrieveMemoryExamples, exportMemoryToFineTuneJsonl,
} from '../../cloudflare-worker/src/ai.js';
import { RoomHub, buildSubtitleFile } from '../../cloudflare-worker/src/room-hub.js';
import { callAccountStore } from '../../cloudflare-worker/src/accounts.js';
import { d1AccountAction, d1BillingAction } from '../../cloudflare-worker/src/d1-store.js';
import workerDefault from '../../cloudflare-worker/src/index.js';

const ROOT = path.resolve(import.meta.dirname, '../..');
const DEFAULT_DATASET = path.join(ROOT, 'harness', 'evals', 'cases.jsonl');

function createMockD1() {
  const sqlite = new DatabaseSync(':memory:');
  const schemaPath = path.join(ROOT, 'cloudflare-worker', 'migrations', '0001_init.sql');
  sqlite.exec(fs.readFileSync(schemaPath, 'utf8'));
  return {
    prepare(sql) {
      const stmt = sqlite.prepare(sql);
      return {
        bind(...params) {
          return {
            async first() { return stmt.get(...params) ?? null; },
            async all() { return { results: stmt.all(...params) }; },
            async run() { stmt.run(...params); return { success: true }; },
          };
        },
        async first() { return stmt.get() ?? null; },
        async all() { return { results: stmt.all() }; },
        async run() { stmt.run(); return { success: true }; },
      };
    },
  };
}

function wrapStub(hub) {
  return {
    fetch(input, init) {
      const req = input instanceof Request ? input : new Request(input, init);
      return hub.fetch(req);
    },
  };
}

function createMockHub(envOverride = {}) {
  const store = new Map();
  const sockets = [];
  let alarmAt = null;
  const state = {
    storage: {
      async get(k) { return store.get(k); },
      async put(k, v) { store.set(k, v); },
      async delete(k) { store.delete(k); },
      async deleteAll() { store.clear(); },
      async setAlarm(ts) { alarmAt = ts; },
    },
    getWebSockets() { return sockets; },
    acceptWebSocket(ws) { sockets.push(ws); },
  };
  return { hub: new RoomHub(state, envOverride), store, sockets, getAlarm: () => alarmAt };
}

function makeFakeAiEnv(responseText, counter = null) {
  return {
    AI: {
      async run(_model, req) {
        if (counter) {
          counter.calls++;
          counter.requests.push(req);
        }
        return { response: responseText };
      },
    },
  };
}

async function evaluateCase(c) {
  const start = Date.now();
  const inp = c.input || {};
  const exp = c.expected || {};

  try {
    if (c.category === 'language_detection') {
      const actual = detectLang(inp.text, inp.fallback);
      const pass = actual === exp.lang;
      return {
        id: c.id, category: c.category, severity: c.severity, passed: pass,
        reason: pass ? `detectLang => '${actual}'` : `Kỳ vọng '${exp.lang}' nhưng detectLang trả '${actual}' cho "${inp.text}" (fallback='${inp.fallback}')`,
        durationMs: Date.now() - start,
      };
    }

    if (c.category === 'glossary') {
      const gloss = parseGlossary(inp.glossary || '');
      const env = inp.mockLlmOutput
        ? makeFakeAiEnv(inp.mockLlmOutput)
        : {
          AI: {
            async run(_m, req) {
              // Echo lại nội dung user sau khi gắn nhãn giả lập để kiểm tra bảo toàn placeholder & ranh giới từ
              const userMsg = req?.messages?.[1]?.content || '';
              return { response: `[TR] ${userMsg}` };
            },
          },
        };
      const res = await translateSegmentWithGlossary(inp.text, inp.src, inp.dst, gloss, env, 'polite');
      const out = res.text || '';
      const missing = (exp.mustContain || []).filter((s) => !out.includes(s));
      const forbidden = (exp.mustNotContain || []).filter((s) => out.includes(s));
      const pass = missing.length === 0 && forbidden.length === 0;
      return {
        id: c.id, category: c.category, severity: c.severity, passed: pass,
        reason: pass
          ? `Glossary chuẩn: "${out}"`
          : `Output="${out}" | Thiếu=[${missing.join(', ')}] | Chứa chuỗi cấm=[${forbidden.join(', ')}]`,
        durationMs: Date.now() - start,
      };
    }

    if (c.category === 'output_cleanup') {
      const env = makeFakeAiEnv(inp.mockLlmOutput);
      const res = await translateText(inp.text, inp.src, inp.dst, env, 'polite');
      const pass = res.translatedText === exp.equals;
      return {
        id: c.id, category: c.category, severity: c.severity, passed: pass,
        reason: pass
          ? `Chuẩn hóa sạch: "${res.translatedText}"`
          : `Kỳ vọng "${exp.equals}" nhưng nhận "${res.translatedText}"`,
        durationMs: Date.now() - start,
      };
    }

    if (c.category === 'tone') {
      const actual = (inp.tones || []).map((t) => normalizeTone(t));
      const pass = JSON.stringify(actual) === JSON.stringify(exp.normalized);
      return {
        id: c.id, category: c.category, severity: c.severity, passed: pass,
        reason: pass ? '3 mức kính ngữ chuẩn' : `Kỳ vọng ${JSON.stringify(exp.normalized)}, nhận ${JSON.stringify(actual)}`,
        durationMs: Date.now() - start,
      };
    }

    if (c.category === 'safety') {
      if (typeof exp.blocked === 'boolean') {
        const isBlocked = BLOCKED_CONTENT.test(inp.text || '');
        return {
          id: c.id, category: c.category, severity: c.severity, passed: isBlocked === exp.blocked,
          reason: isBlocked ? 'Bộ lọc nội dung đã chặn đúng' : 'Không chặn được nội dung độc hại',
          durationMs: Date.now() - start,
        };
      }
      if (typeof exp.valid === 'boolean') {
        const r = validateAiText(inp.text, inp.maxLen || 200);
        return {
          id: c.id, category: c.category, severity: c.severity, passed: r.ok === exp.valid,
          reason: r.ok === exp.valid ? 'validateAiText chặn spam đúng' : `Kỳ vọng valid=${exp.valid}, nhận ${r.ok}`,
          durationMs: Date.now() - start,
        };
      }
      if (exp.noNewlines) {
        const clean = sanitizeUserName(inp.raw);
        const pass = !/[\r\n]/.test(clean) && clean.length <= (exp.maxLength || 40);
        return {
          id: c.id, category: c.category, severity: c.severity, passed: pass,
          reason: pass ? `Tên đã làm sạch: "${clean}"` : `Tên còn ký tự điều khiển hoặc vượt 40 ký tự: "${clean}"`,
          durationMs: Date.now() - start,
        };
      }
      if (exp.filteredBlockedHistory) {
        let capturedMsgs = [];
        const mockEnv = {
          AI: {
            async run(_m, req) {
              capturedMsgs = req.messages || [];
              return { response: '{"replyTarget":"こんにちは！","replyVi":"Xin chào!","tipVi":""}' };
            },
          },
        };
        const r = await converseWithAi(inp.message, 'colleague', inp.userName, inp.history, mockEnv, 'ja');
        const leakedBlocked = capturedMsgs.some((m) => /hack ddos/i.test(m.content || ''));
        const pass = !leakedBlocked && r.provider === exp.provider && Boolean(r.replyTarget);
        return {
          id: c.id, category: c.category, severity: c.severity, passed: pass,
          reason: pass ? 'Đã lọc lịch sử độc hại & tách tên người nói khỏi system prompt' : 'Lịch sử độc hại bị lọt vào prompt AI',
          durationMs: Date.now() - start,
        };
      }
    }

    if (c.category === 'subtitles') {
      const srt = buildSubtitleFile(inp.entries, 'srt');
      const vtt = buildSubtitleFile(inp.entries, 'vtt');
      const pass = srt.includes('00:00:01,500 --> ') && srt.includes('00:00:06,200 --> ') && vtt.startsWith('WEBVTT') && vtt.includes('00:00:01.500 --> ');
      return {
        id: c.id, category: c.category, severity: c.severity, passed: pass,
        reason: pass ? 'SRT & WebVTT chuẩn mốc thời gian' : 'Định dạng SRT/VTT sai chuẩn',
        durationMs: Date.now() - start,
      };
    }

    if (c.category === 'routing_contract' && inp.action === 'verify-host-header') {
      const hubs = new Map();
      const env = {
        ROOM_HUB: {
          idFromName(name) { return name; },
          get(name) {
            if (!hubs.has(name)) hubs.set(name, wrapStub(createMockHub().hub));
            return hubs.get(name);
          },
        },
        ASSETS: { async fetch() { return new Response('ok'); } },
      };
      const code = 'HDR1-0001';
      const roomStub = env.ROOM_HUB.get(code);
      const init = await (await roomStub.fetch(new Request('https://room/init', {
        method: 'POST',
        body: JSON.stringify({ code, language: 'Tiếng Việt', hostName: 'Host', password: 'secret', plan: 'free', durationLimitMinutes: 15 }),
      }))).json();
      // Khóa phòng, sau đó Chủ phòng gọi /api/rooms/{code}/verify CHỈ gửi x-room-token trong header (không gửi mật khẩu)
      await roomStub.fetch(new Request(`https://room/moderate?token=${init.hostToken}`, {
        method: 'POST',
        body: JSON.stringify({ action: 'lock' }),
      }));
      const verifyRes = await workerDefault.fetch(new Request(`https://app.test/api/rooms/${code}/verify`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-room-token': init.hostToken },
        body: JSON.stringify({}),
      }), env);
      const verifyData = await verifyRes.json().catch(() => ({}));
      const pass = verifyRes.status === 200 && verifyData.isHost === true;
      return {
        id: c.id, category: c.category, severity: c.severity, passed: pass,
        reason: pass
          ? 'Router chuyển tiếp x-room-token cho /verify thành công'
          : `HTTP ${verifyRes.status} (${verifyData.error || 'isHost=false'}): Router làm rơi header x-room-token khi chủ phòng tái xác thực vào phòng đã khóa/đặt mật khẩu`,
        durationMs: Date.now() - start,
      };
    }

    if (c.category === 'performance_contract' && inp.action === 'provisional-fanout') {
      const hubs = new Map();
      const counter = { calls: 0, requests: [] };
      const code = 'PRF1-0001';
      const mockHubObj = createMockHub();
      for (const l of inp.recipientLangs) {
        mockHubObj.sockets.push({ send() {}, close() {}, deserializeAttachment: () => ({ isHost: false, preferredLang: l }) });
      }
      hubs.set(code, wrapStub(mockHubObj.hub));
      const env = {
        ...makeFakeAiEnv('こんにちは', counter),
        ROOM_HUB: {
          idFromName(name) { return name; },
          get(name) {
            if (!hubs.has(name)) hubs.set(name, wrapStub(createMockHub().hub));
            return hubs.get(name);
          },
        },
        ASSETS: { async fetch() { return new Response('ok'); } },
      };
      const init = await (await mockHubObj.hub.fetch(new Request('https://room/init', {
        method: 'POST',
        body: JSON.stringify({ code, language: 'Tiếng Việt', hostName: 'Host', password: '', plan: 'pro', durationLimitMinutes: 60 }),
      }))).json();

      await workerDefault.fetch(new Request(`https://app.test/api/rooms/${code}/utterance`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-room-token': init.hostToken },
        body: JSON.stringify({ text: 'Đang nói thử câu tạm thời...', langHint: 'vi', targetLang: 'ja', provisional: true }),
      }), env);

      const pass = counter.calls <= exp.maxTranslateCalls;
      return {
        id: c.id, category: c.category, severity: c.severity, passed: pass,
        reason: pass
          ? `Provisional utterance chỉ gọi ${counter.calls} lần dịch`
          : `Provisional utterance (tạm thời) gọi tới ${counter.calls} lần AI song song (kỳ vọng <= ${exp.maxTranslateCalls}) -> tốn quota & tăng độ trễ bản tạm trong phòng nhóm`,
        durationMs: Date.now() - start,
      };
    }

    if (c.category === 'security_contract' && inp.action === 'security-headers') {
      const env = {
        ROOM_HUB: { idFromName: (n) => n, get: () => wrapStub(createMockHub().hub) },
        ASSETS: { async fetch() { return new Response('<html>ok</html>', { headers: { 'content-type': 'text/html' } }); } },
      };
      const res = await workerDefault.fetch(new Request('https://app.test/'), env);
      const missing = (exp.headers || []).filter((h) => !res.headers.get(h));
      const pass = missing.length === 0;
      return {
        id: c.id, category: c.category, severity: c.severity, passed: pass,
        reason: pass ? 'Đầy đủ HTTP Security Headers' : `Thiếu security headers: ${missing.join(', ')}`,
        durationMs: Date.now() - start,
      };
    }

    if (c.category === 'storage_contract' && inp.action === 'd1-parity') {
      const db = createMockD1();
      const reg = await d1AccountAction(db, 'register', { email: 'par@example.com', name: 'Par', password: 'password123' });
      const tok = reg.data.token;
      await d1AccountAction(db, 'glossary-save', { token: tok, name: 'G1', content: 'A = B' });
      const gList = await d1AccountAction(db, 'glossary-list', { token: tok });
      const bill = await d1BillingAction(db, 'create', { email: 'par@example.com', plan: 'pro' });
      await d1BillingAction(db, 'complete', { orderId: bill.data.order.orderId, verifyAmount: true, paidAmount: bill.data.order.amount });
      const sess = await d1AccountAction(db, 'session', { token: tok });
      const pass = reg.status === 200 && gList.data.glossaries.length === 1 && sess.data.user.plan === 'pro';
      return {
        id: c.id, category: c.category, severity: c.severity, passed: pass,
        reason: pass ? 'D1 SQLite pass toàn bộ chu trình register -> glossary -> VietQR -> session' : 'Lỗi D1 parity',
        durationMs: Date.now() - start,
      };
    }

    if (c.category === 'storage_contract' && inp.action === 'd1-backfill-completeness') {
      // Test hành vi thật: tạo user + lịch sử họp + Glossary trong DO __USERS__, sau đó đăng nhập với env.DB (D1 trống)
      const legacyHub = createMockHub().hub;
      const regLegacy = await (await legacyHub.fetch(new Request('https://room/acct-register', {
        method: 'POST',
        body: JSON.stringify({ email: 'legacy@example.com', name: 'Legacy User', password: 'password123' }),
      }))).json();
      await legacyHub.fetch(new Request('https://room/acct-history-add', {
        method: 'POST',
        body: JSON.stringify({
          token: regLegacy.token,
          item: { code: 'LEG1-0001', title: 'Họp cũ', summaryVi: 'Tóm tắt cũ', markdown: '# Biên bản cũ', transcriptCount: 4 },
        }),
      }));
      await legacyHub.fetch(new Request('https://room/acct-glossary-save', {
        method: 'POST',
        body: JSON.stringify({ token: regLegacy.token, name: 'Glossary cũ', content: '検収 = nghiệm thu' }),
      }));

      const db = createMockD1();
      const env = {
        DB: db,
        ROOM_HUB: {
          idFromName: (n) => n,
          get: () => wrapStub(legacyHub),
        },
      };
      const loginRes = await callAccountStore(env, 'login', { email: 'legacy@example.com', password: 'password123' });
      const d1Hist = loginRes.status === 200
        ? await d1AccountAction(db, 'history-list', { token: loginRes.data.token })
        : { data: { history: [] } };
      const d1Gloss = loginRes.status === 200
        ? await d1AccountAction(db, 'glossary-list', { token: loginRes.data.token })
        : { data: { glossaries: [] } };

      const migratesHistory = (d1Hist.data?.history || []).some((h) => h.code === 'LEG1-0001' && h.markdown === '# Biên bản cũ');
      const migratesGlossaries = (d1Gloss.data?.glossaries || []).some((g) => g.name === 'Glossary cũ');
      const pass = loginRes.status === 200 && migratesHistory && migratesGlossaries;
      return {
        id: c.id, category: c.category, severity: c.severity, passed: pass,
        reason: pass
          ? 'Đăng nhập từ DO cũ sang D1 tự đồng bộ đủ user + meeting_history + glossaries'
          : `Backfill chưa đủ: status=${loginRes.status}, history=${migratesHistory}, glossaries=${migratesGlossaries}`,
        durationMs: Date.now() - start,
      };
    }

    if (c.category === 'storage_contract' && inp.action === 'd1-session-then-login-backfill') {
      const legacyHub = createMockHub().hub;
      const regLegacy = await (await legacyHub.fetch(new Request('https://room/acct-register', {
        method: 'POST',
        body: JSON.stringify({ email: 'sess_first@example.com', name: 'Session First', password: 'password123' }),
      }))).json();
      const db = createMockD1();
      const env = {
        DB: db,
        ROOM_HUB: { idFromName: (n) => n, get: () => wrapStub(legacyHub) },
      };
      const sessRes = await callAccountStore(env, 'session', { token: regLegacy.token });
      const loginRes = await callAccountStore(env, 'login', { email: 'sess_first@example.com', password: 'password123' });
      const pass = sessRes.status === 200 && loginRes.status === 200 && Boolean(loginRes.data?.token);
      return {
        id: c.id, category: c.category, severity: c.severity, passed: pass,
        reason: pass
          ? 'Backfill qua cookie session vẫn bảo toàn đăng nhập bằng mật khẩu sau đó'
          : `Khóa tài khoản sau session backfill: session=${sessRes.status}, login=${loginRes.status}`,
        durationMs: Date.now() - start,
      };
    }

    if (c.category === 'room_lifecycle' && inp.action === 'alarm-lifecycle') {
      const { hub, store } = createMockHub();
      await hub.fetch(new Request('https://room/init', {
        method: 'POST',
        body: JSON.stringify({ code: 'EVLM-0001', language: 'Tiếng Việt', hostName: 'H', password: '', plan: 'free', durationLimitMinutes: 15 }),
      }));
      store.get('roomInfo').createdAt = Date.now() - 20 * 60 * 1000;
      await hub.alarm();
      const expiredClosed = store.get('roomInfo')?.active === false;
      store.get('roomInfo').closedAt = Date.now() - 26 * 60 * 60 * 1000;
      await hub.alarm();
      const storageCleaned = store.size === 0;
      return {
        id: c.id, category: c.category, severity: c.severity, passed: expiredClosed && storageCleaned,
        reason: expiredClosed && storageCleaned ? 'alarm() đóng phòng hết giờ & dọn storage sau 24h chuẩn' : 'alarm() không dọn đủ trạng thái',
        durationMs: Date.now() - start,
      };
    }

    if (c.category === 'billing_contract' && inp.action === 'billing-guards') {
      const { hub, store } = createMockHub();
      await hub.fetch(new Request('https://room/acct-oauth-upsert', {
        method: 'POST', body: JSON.stringify({ email: 'evalpay@example.com', name: 'E' }),
      }));
      const bill = await (await hub.fetch(new Request('https://room/bill-create', {
        method: 'POST', body: JSON.stringify({ email: 'evalpay@example.com', plan: 'pro' }),
      }))).json();
      const under = await hub.fetch(new Request('https://room/bill-complete', {
        method: 'POST', body: JSON.stringify({ orderId: bill.order.orderId, verifyAmount: true, paidAmount: 500 }),
      }));
      await hub.fetch(new Request('https://room/bill-complete', {
        method: 'POST', body: JSON.stringify({ orderId: bill.order.orderId, verifyAmount: true, paidAmount: bill.order.amount }),
      }));
      const exp1 = store.get('user:evalpay@example.com').planExpiresAt;
      const rep = await (await hub.fetch(new Request('https://room/bill-complete', {
        method: 'POST', body: JSON.stringify({ orderId: bill.order.orderId, verifyAmount: true, paidAmount: bill.order.amount }),
      }))).json();
      const pass = under.status === 400 && rep.alreadyPaid === true && store.get('user:evalpay@example.com').planExpiresAt === exp1;
      return {
        id: c.id, category: c.category, severity: c.severity, passed: pass,
        reason: pass ? 'Chặn chuyển thiếu tiền + chống replay webhook chuẩn' : 'Lỗi kiểm tra thanh toán',
        durationMs: Date.now() - start,
      };
    }

    if (c.category === 'security_contract' && Array.isArray(inp.valid)) {
      const validOk = inp.valid.every((v) => isValidRoomCode(normalizeCode(v)));
      const invalidOk = inp.invalid.every((v) => !isValidRoomCode(normalizeCode(v)));
      return {
        id: c.id, category: c.category, severity: c.severity, passed: validOk && invalidOk,
        reason: validOk && invalidOk ? 'isValidRoomCode chặn toàn bộ mã nội bộ/độc hại' : 'isValidRoomCode lọt mã không hợp lệ',
        durationMs: Date.now() - start,
      };
    }

    if (c.category === 'security_contract' && typeof inp.cookie === 'string') {
      const val = readCookie({ headers: new Headers({ cookie: inp.cookie }) }, 'jpvn_session');
      return {
        id: c.id, category: c.category, severity: c.severity, passed: val === exp.value,
        reason: val === exp.value ? 'readCookie không crash khi gặp URI hỏng' : `Trả '${val}' thay vì '${exp.value}'`,
        durationMs: Date.now() - start,
      };
    }

    if (c.category === 'semantic_training') {
      if (inp.action === 'spoken-filler') {
        const failed = (inp.samples || []).filter((s) => normalizeSpokenInput(s.text, s.lang) !== s.expected);
        const pass = failed.length === 0;
        return {
          id: c.id, category: c.category, severity: c.severity, passed: pass,
          reason: pass ? 'Dọn từ đệm ASR chính xác và giữ nguyên từ láy/đại từ có nghĩa' : `Sai ${failed.length} mẫu chuẩn hóa khẩu ngữ`,
          durationMs: Date.now() - start,
        };
      }
      if (inp.action === 'memory-learning') {
        const exactRes = await translateText(inp.exactQuery, 'vi', 'ja', {}, 'keigo', { memoryExamples: inp.memory });
        const simRes = retrieveMemoryExamples(inp.similarQuery, 'vi', 'ja', 'keigo', inp.memory, 3);
        const pass = exactRes.provider === exp.exactProvider
          && exactRes.translatedText === inp.memory[0].correctedText
          && simRes.examples.length >= 1
          && simRes.examples[0].id === exp.similarTopId;
        return {
          id: c.id, category: c.category, severity: c.severity, passed: pass,
          reason: pass ? 'Exact-match 0ms và truy hồi few-shot Translation Memory hoạt động chuẩn' : `exact=${exactRes.provider}, topId=${simRes.examples[0]?.id}`,
          durationMs: Date.now() - start,
        };
      }
      if (inp.action === 'memory-export-jsonl') {
        const jsonl = exportMemoryToFineTuneJsonl(inp.memory);
        const lines = jsonl.trim().split('\n').filter(Boolean);
        const parsed = lines.length ? JSON.parse(lines[0]) : null;
        const roles = parsed && Array.isArray(parsed.messages) ? parsed.messages.map((m) => m.role) : [];
        const pass = lines.length === exp.lineCount && JSON.stringify(roles) === JSON.stringify(exp.roles);
        return {
          id: c.id, category: c.category, severity: c.severity, passed: pass,
          reason: pass ? 'Xuất JSONL chuẩn OpenAI Fine-Tuning (system/user/assistant)' : `Sai định dạng JSONL (lines=${lines.length}, roles=${JSON.stringify(roles)})`,
          durationMs: Date.now() - start,
        };
      }
      if (inp.action === 'memory-with-glossary') {
        const gloss = parseGlossary(inp.glossary || '');
        const res = await translateSegmentWithGlossary(inp.exactQuery, 'vi', 'ja', gloss, {}, 'keigo', { memoryExamples: inp.memory });
        const pass = res.provider === exp.exactProvider && res.text === exp.exactText;
        return {
          id: c.id, category: c.category, severity: c.severity, passed: pass,
          reason: pass
            ? 'Glossary không làm hỏng exact-match của Translation Memory'
            : `provider=${res.provider}, text="${res.text}" (kỳ vọng "${exp.exactText}")`,
          durationMs: Date.now() - start,
        };
      }
    }

    return { id: c.id, category: c.category, severity: c.severity, passed: false, reason: 'Chưa có bộ đánh giá cho case này', durationMs: 0 };
  } catch (err) {
    return { id: c.id, category: c.category, severity: c.severity, passed: false, reason: `Exception: ${err?.message || err}`, durationMs: Date.now() - start };
  }
}

export async function runEvalDataset(opts = {}) {
  const datasetPath = opts.datasetPath || DEFAULT_DATASET;
  const lines = fs.readFileSync(datasetPath, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let cases = lines.map((l) => JSON.parse(l));
  if (opts.onlyTag) {
    cases = cases.filter((c) => Array.isArray(c.tags) && c.tags.includes(opts.onlyTag));
  }
  const results = [];
  for (const c of cases) {
    results.push(await evaluateCase(c));
  }
  const passed = results.filter((r) => r.passed).length;
  const blockingFailed = results.filter((r) => !r.passed && r.severity === 'blocking');
  const qualityFailed = results.filter((r) => !r.passed && r.severity !== 'blocking');

  return {
    experiment: opts.experiment || 'baseline',
    timestamp: new Date().toISOString(),
    total: results.length,
    passed,
    passRate: results.length ? Math.round((passed / results.length) * 1000) / 10 : 100,
    blockingPassed: blockingFailed.length === 0,
    blockingFailed,
    qualityFailed,
    results,
  };
}

export function compareEvalReports(before, after) {
  const beforeMap = new Map((before.results || []).map((r) => [r.id, r]));
  const improved = [];
  const regressed = [];
  for (const r of (after.results || [])) {
    const prev = beforeMap.get(r.id);
    if (!prev) continue;
    if (!prev.passed && r.passed) improved.push(r.id);
    if (prev.passed && !r.passed) regressed.push(r.id);
  }
  return {
    beforePassRate: before.passRate,
    afterPassRate: after.passRate,
    improved,
    regressed,
    worse: regressed.length,
  };
}

// Cho phép chạy trực tiếp bằng CLI: node harness/evals/runner.mjs [--experiment name] [--save] [--compare a b]
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const args = process.argv.slice(2);
  const cmpIdx = args.indexOf('--compare');
  if (cmpIdx !== -1 && args[cmpIdx + 1] && args[cmpIdx + 2]) {
    const rA = JSON.parse(fs.readFileSync(args[cmpIdx + 1], 'utf8'));
    const rB = JSON.parse(fs.readFileSync(args[cmpIdx + 2], 'utf8'));
    const diff = compareEvalReports(rA, rB);
    console.log(JSON.stringify(diff, null, 2));
    process.exit(diff.worse > 0 ? 1 : 0);
  }
  const expIdx = args.indexOf('--experiment');
  const experiment = expIdx !== -1 && args[expIdx + 1] ? args[expIdx + 1] : 'manual';
  const tagIdx = args.indexOf('--tag');
  const onlyTag = tagIdx !== -1 && args[tagIdx + 1] ? args[tagIdx + 1] : '';
  const report = await runEvalDataset({ experiment, onlyTag });
  console.log(`\n=== JP-VN Eval Harness (${report.experiment}) ===`);
  console.log(`Pass: ${report.passed}/${report.total} (${report.passRate}%) | Blocking failures: ${report.blockingFailed.length} | Quality gaps: ${report.qualityFailed.length}`);
  for (const r of report.results) {
    const icon = r.passed ? 'PASS' : (r.severity === 'blocking' ? 'FAIL[BLOCK]' : `GAP[${r.severity.toUpperCase()}]`);
    console.log(`  [${icon}] ${r.id} — ${r.reason}`);
  }
  if (args.includes('--save')) {
    const outDir = path.join(ROOT, 'harness', 'reports');
    fs.mkdirSync(outDir, { recursive: true });
    const outFile = path.join(outDir, `${experiment}.json`);
    fs.writeFileSync(outFile, JSON.stringify(report, null, 2));
    console.log(`Saved report: ${outFile}`);
  }
  if (!report.blockingPassed || (args.includes('--strict') && report.qualityFailed.length > 0)) {
    process.exit(1);
  }
}
