// Hằng số & tiện ích dùng chung cho toàn bộ Worker

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const PROVISIONAL_TARGET_MS = 2000;
export const FINAL_TARGET_MS = 4000;
export const MAX_CHAT_TURNS = 20;
export const MAX_CHAT_DAILY_GUEST = 40;
export const MAX_CHAT_DAILY_USER = 100;
export const MAX_PARTICIPANTS = 2;

// Gói người dùng -> số phút tối đa và số người tối đa mỗi phòng
export const PLAN_LIMITS = { free: 15, pro: 60, business: 240 };
const PLAN_PARTICIPANTS = { free: 2, pro: 4, business: 6 };
export const PLAN_PRICES_VND = { free: 0, pro: 199000, business: 499000 };

export function maxParticipantsForPlan(plan) {
  const k = String(plan || 'free').trim().toLowerCase();
  return PLAN_PARTICIPANTS[k] || 2;
}

// Giới hạn tần suất theo IP (số lượt / 60 giây)
export const RATE_LIMITS = {
  'create-room': 10,
  verify: 10,
  translate: 30,
  converse: 20,
  document: 6,
  utterance: 150,
  chat: 30,
  auth: 10,
  me: 30,
  admin: 15,
};

// Giới hạn kích thước dữ liệu đầu vào chống spam API & đốt token AI
export const INPUT_LIMITS = {
  MAX_JSON_BYTES: 100 * 1024,
  MAX_FILE_BYTES: 512 * 1024,
  MAX_AUDIO_BYTES: 2 * 1024 * 1024,
  MAX_TRANSLATE_CHARS: 5000,
  MAX_TRANSLATE_PARAGRAPHS: 30,
  MAX_UTTERANCE_CHARS: 600,
  MAX_CONVERSE_CHARS: 1000,
  MAX_CONVERSE_HISTORY: 12,
  MAX_GLOSSARY_CHARS: 3000,
  MAX_CHAT_CHARS: 600,
};

const REPEAT_SPAM_RE = /(.)\1{29,}/;

export function validateAiText(raw, maxLen, fieldLabel = 'Nội dung') {
  const text = String(raw || '').trim();
  if (!text) return { ok: false, error: `${fieldLabel} không được để trống.` };
  if (text.length > maxLen) {
    return { ok: false, error: `${fieldLabel} quá dài (tối đa ${maxLen.toLocaleString('vi-VN')} ký tự).` };
  }
  if (REPEAT_SPAM_RE.test(text)) {
    return { ok: false, error: `${fieldLabel} có dấu hiệu spam ký tự lặp lại, vui lòng nhập nội dung hợp lệ.` };
  }
  return { ok: true, text };
}

export const BLOCKED_CONTENT = /(hack|ddos|malware|ransomware|exploit|\bbomb?\b|vũ khí|tự tử|ma túy|porn|xxx|\bsex\b|fuck|địt|đụ|lồn|cặc|死ね|殺す)/i;

export const OFFLINE_FALLBACK = {
  'xin chào': 'こんにちは',
  'cảm ơn': 'ありがとうございます',
  'tạm biệt': 'さようなら',
  'こんにちは': 'Xin chào',
  'ありがとうございます': 'Cảm ơn bạn rất nhiều',
  'よろしくお願いします': 'Rất mong được hợp tác với bạn',
};

export const LANG_LABELS = {
  vi: 'Tiếng Việt',
  ja: '日本語',
  en: 'English',
  ko: '한국어',
  zh: '中文',
};

const VI_DIACRITICS = /[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/i;

export function normalizeTone(tone) {
  const t = String(tone || 'polite').trim().toLowerCase();
  if (t === 'keigo' || t === 'formal') return 'keigo';
  if (t === 'casual') return 'casual';
  return 'polite';
}

export function normalizeCode(code) {
  const clean = (code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (clean.length === 8) return `${clean.slice(0, 4)}-${clean.slice(4)}`;
  return (code || '').trim().toUpperCase();
}

const ROOM_CODE_RE = /^[A-Z0-9]{4}-[A-Z0-9]{4}$/;

export function isValidRoomCode(code) {
  return ROOM_CODE_RE.test(normalizeCode(code));
}

export function sanitizeUserName(raw, fallback = 'Bạn') {
  const clean = String(raw || '').replace(/[\r\n\t\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
  return clean || fallback;
}

export async function readJsonBody(request, maxBytes = INPUT_LIMITS.MAX_JSON_BYTES) {
  try {
    const raw = await request.text();
    if (!raw) return { ok: true, data: {} };
    if (new TextEncoder().encode(raw).length > maxBytes) {
      return { ok: false, status: 413, error: 'Dữ liệu gửi lên quá lớn (tối đa 100KB).' };
    }
    const parsed = JSON.parse(raw);
    return { ok: true, data: parsed && typeof parsed === 'object' ? parsed : {} };
  } catch (_) {
    return { ok: false, status: 400, error: 'Dữ liệu JSON không hợp lệ.' };
  }
}

export function randomRoomCode() {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < 8; i++) {
    if (i === 4) out += '-';
    out += ALPHABET[bytes[i] % ALPHABET.length];
  }
  return out;
}

export function randomToken(byteLen = 24) {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  return toHex(bytes);
}

export function normalizeLang(lang) {
  const l = (lang || '').trim().toLowerCase();
  if (l.startsWith('ja') || l.includes('jp') || l.includes('日本') || l.includes('nhật')) return 'ja';
  if (l.startsWith('en') || l.includes('english') || l.includes('anh')) return 'en';
  if (l.startsWith('ko') || l.includes('kr') || l.includes('한국') || l.includes('hàn')) return 'ko';
  if (l.startsWith('zh') || l.includes('cn') || l.includes('中文') || l.includes('trung')) return 'zh';
  return 'vi';
}

const EN_COMMON_WORDS = new Set([
  'the', 'is', 'are', 'am', 'was', 'were', 'be', 'been', 'being',
  'will', 'would', 'can', 'could', 'should', 'must', 'may', 'might',
  'have', 'has', 'had', 'do', 'does', 'did',
  'this', 'that', 'these', 'those', 'we', 'you', 'they', 'he', 'she', 'it',
  'my', 'your', 'our', 'their', 'his', 'her',
  'for', 'with', 'from', 'about', 'into', 'over', 'after', 'before', 'between',
  'and', 'or', 'not', 'but', 'if', 'then', 'because', 'while',
  'what', 'when', 'where', 'which', 'who', 'how', 'why',
  'please', 'thank', 'thanks', 'hello', 'good', 'morning', 'afternoon',
  'today', 'tomorrow', 'yesterday', 'week', 'friday', 'monday',
  'meeting', 'project', 'schedule', 'deploy', 'review', 'check', 'update', 'pull', 'request',
]);

function looksLikeEnglish(text) {
  const words = (text.toLowerCase().match(/[a-z]{2,}/g) || []);
  if (!words.length) return false;
  let hits = 0;
  for (const w of words) {
    if (EN_COMMON_WORDS.has(w)) hits++;
  }
  return hits >= 2 || (hits >= 1 && words.length <= 4);
}

export function detectLang(text, fallback) {
  if (!text || !text.trim()) return normalizeLang(fallback);
  let kana = 0;
  let hangul = 0;
  let cjk = 0;
  let viDia = 0;
  let latin = 0;
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    if ((code >= 0x3040 && code <= 0x309f) || (code >= 0x30a0 && code <= 0x30ff)) kana++;
    else if ((code >= 0xac00 && code <= 0xd7af) || (code >= 0x1100 && code <= 0x11ff) || (code >= 0x3130 && code <= 0x318f)) hangul++;
    else if (code >= 0x4e00 && code <= 0x9fff) cjk++;
    else if (VI_DIACRITICS.test(ch)) { viDia++; latin++; }
    else if (/[A-Za-z]/.test(ch)) latin++;
  }
  if (kana > 0) return 'ja';
  if (hangul > 0) return 'ko';
  if (cjk > 0 && cjk >= latin / 3) return normalizeLang(fallback) === 'ja' ? 'ja' : 'zh';
  if (viDia > 0) return 'vi';
  if (latin > 0) {
    if (looksLikeEnglish(text)) return 'en';
    return normalizeLang(fallback) === 'vi' ? 'vi' : 'en';
  }
  return normalizeLang(fallback);
}

export function oppositeLang(lang, fallbackLang = '') {
  const src = normalizeLang(lang);
  if (fallbackLang) {
    const fb = normalizeLang(fallbackLang);
    if (fb !== src) return fb;
  }
  return src === 'vi' ? 'ja' : 'vi';
}

export function nowTimeStr() {
  return new Date().toTimeString().slice(0, 8);
}

export function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...extraHeaders },
  });
}

export function parseGlossary(raw) {
  const pairs = [];
  if (!raw || !raw.trim()) return pairs;
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    let idx = t.indexOf('=');
    if (idx <= 0) idx = t.indexOf(':');
    if (idx > 0 && idx < t.length - 1) {
      const term = t.slice(0, idx).trim();
      const target = t.slice(idx + 1).trim();
      if (term && target) pairs.push([term, target]);
    }
  }
  return pairs;
}

export function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function normalizePlan(p) {
  const k = String(p || 'free').trim().toLowerCase();
  return PLAN_LIMITS[k] ? k : 'free';
}

export function resolveDurationMinutes(plan, requested) {
  const maxMin = PLAN_LIMITS[normalizePlan(plan)] || 15;
  const req = Number(requested);
  if (Number.isFinite(req) && req >= 5) return Math.min(maxMin, Math.round(req));
  return maxMin;
}

export function clientIp(request) {
  return request.headers.get('cf-connecting-ip')
    || (request.headers.get('x-forwarded-for') || '').split(',')[0].trim()
    || 'local';
}

// ---- Băm mật khẩu ----

function toHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function fromHex(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}

/** So sánh 2 chuỗi trong thời gian cố định để tránh tấn công dò theo thời gian phản hồi. */
export function safeEqual(a, b) {
  const x = String(a || '');
  const y = String(b || '');
  let diff = x.length ^ y.length;
  const len = Math.max(x.length, y.length);
  for (let i = 0; i < len; i++) diff |= (x.charCodeAt(i) || 0) ^ (y.charCodeAt(i) || 0);
  return diff === 0;
}

/** SHA-256 có salt riêng — dùng cho mật khẩu phòng (nhanh, đủ an toàn với mật khẩu tạm thời). */
export async function hashRoomPassword(password, saltHex) {
  const salt = saltHex || randomToken(16);
  const data = new TextEncoder().encode(`${salt}:${password}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return { salt, hash: toHex(new Uint8Array(digest)) };
}

/** PBKDF2-SHA256 — dùng cho mật khẩu tài khoản người dùng (100.000 vòng theo khuyến nghị OWASP). */
export async function hashUserPassword(password, saltHex, iterations = 100000) {
  const salt = saltHex ? fromHex(saltHex) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  return { salt: toHex(salt), hash: toHex(new Uint8Array(bits)), iterations };
}

// ---- Cookie phiên đăng nhập ----

export const SESSION_COOKIE = 'jpvn_session';
export const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;

export function readCookie(request, name) {
  const raw = request.headers.get('cookie') || '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) {
      try {
        return decodeURIComponent(v.join('='));
      } catch (_) {
        return '';
      }
    }
  }
  return '';
}

export function sessionCookie(token, request, maxAge = SESSION_TTL_SECONDS) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}
