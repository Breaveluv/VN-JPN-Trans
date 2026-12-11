// JP-VN Translate · Cloudflare Worker + Durable Object (RoomHub với SQLite bền vững)
// Hỗ trợ đầy đủ F01-F09: WebSocket realtime, WebRTC P2P, Daily, Whisper/MyMemory, Transcript SQLite (.txt), Chatbot song ngữ, Dịch tài liệu + Glossary

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PROVISIONAL_TARGET_MS = 2000;
const FINAL_TARGET_MS = 4000;
const MAX_CHAT_TURNS = 20;
const MAX_PARTICIPANTS = 2;

const BLOCKED_CONTENT = /(hack|ddos|malware|ransomware|exploit|\bbom\b|vũ khí|tự tử|ma túy|porn|xxx|\bsex\b|fuck|địt|đụ|lồn|cặc|死ね|殺す)/i;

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

const LANG_LABELS = {
  vi: 'Tiếng Việt',
  ja: '日本語',
  en: 'English',
  ko: '한국어',
  zh: '中文',
};

const VI_DIACRITICS = /[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/i;

function normalizeLang(lang) {
  const l = (lang || '').trim().toLowerCase();
  if (l.startsWith('ja') || l.includes('jp') || l.includes('日本') || l.includes('nhật')) return 'ja';
  if (l.startsWith('en') || l.includes('english') || l.includes('anh')) return 'en';
  if (l.startsWith('ko') || l.includes('kr') || l.includes('한국') || l.includes('hàn')) return 'ko';
  if (l.startsWith('zh') || l.includes('cn') || l.includes('中文') || l.includes('trung')) return 'zh';
  return 'vi';
}

function detectLang(text, fallback) {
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
  if (latin > 0) return normalizeLang(fallback) === 'vi' ? 'vi' : 'en';
  return normalizeLang(fallback);
}

function oppositeLang(lang) {
  return normalizeLang(lang) === 'vi' ? 'ja' : 'vi';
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

function parseGlossary(raw) {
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

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function translateText(text, sourceLang, targetLang, env) {
  const start = Date.now();
  const src = normalizeLang(sourceLang);
  const dst = targetLang ? normalizeLang(targetLang) : oppositeLang(src);
  if (!text || !text.trim()) {
    return { translatedText: '', sourceLang: src, targetLang: dst, provider: 'empty', latencyMs: 0 };
  }

  const JA_TO_VI_PROMPT = `Bạn là một chuyên gia biên dịch song ngữ Nhật - Việt chuyên nghiệp với nhiều năm kinh nghiệm trong lĩnh vực Công nghệ thông tin (IT), kinh doanh và giao tiếp công sở. Hãy dịch chính xác, tự nhiên từ tiếng Nhật sang tiếng Việt theo các quy tắc sau:

1. Văn phong tự nhiên, thuần Việt:
- Dịch chính xác tuyệt đối nghĩa của mọi từ Kanji, trợ từ và mốc thời gian (ví dụ: 出張 = đi công tác, 明日から = từ ngày mai; tuyệt đối không đổi nghĩa hay suy diễn sai).
- Tránh dịch cứng nhắc từng chữ (word-by-word). Diễn đạt mượt mà theo cách nói tự nhiên của người Việt.
- Không dịch máy móc các mẫu câu nhờ vả lịch sự như "〜ていただけますと幸いです" thành "nếu được thì tốt/hạnh phúc"; hãy dùng cách nói công sở tự nhiên như "rất mong...", "xin vui lòng...".
- Sắp xếp lại trật tự thời gian, địa điểm và mệnh đề cho thuận tai tiếng Việt (ví dụ: "Vào thứ Ba tuần tới" thay vì "Tuần sau vào thứ Ba").

2. Xử lý kính ngữ và sắc thái:
- Chuyển đổi kính ngữ, khiêm nhường ngữ và ngôn ngữ công sở Nhật sang sắc thái lịch sự, chuyên nghiệp phù hợp trong tiếng Việt, chọn đại từ nhân xưng hợp ngữ cảnh ("tôi", "chúng tôi", "anh/chị", "quý đối tác/khách hàng").
- Dịch đúng sắc thái các cụm từ mở đầu email tiếng Nhật (ví dụ: "いつも大変お世話になっております" dịch là "Xin chân thành cảm ơn Quý công ty đã luôn tin tưởng và hợp tác", không dịch cộc lốc là "Xin chào").
- Giữ văn phong trang trọng cho email, tài liệu công việc và tự nhiên cho hội thoại đời thường.

3. Chính xác thuật ngữ chuyên ngành & tên riêng:
- Dịch đúng thuật ngữ IT và kinh doanh (ví dụ: "vấn đề độ trễ" hoặc "tình trạng chậm" cho 遅延問題 trong ngữ cảnh hệ thống, "báo cáo tiến độ" cho 進捗報告).
- Giữ nguyên các thuật ngữ phổ biến trong giới IT Việt Nam như Database, Server, API, Deploy, Bug khi phù hợp với ngữ cảnh kỹ thuật.
- Phiên âm sang chữ Latinh (Romaji) đối với tên người Nhật (ví dụ: 佐藤 -> Sato) và giữ nguyên tên thương hiệu/công ty phiên âm từ tiếng Anh (ví dụ: テックソリューション -> Tech Solution), không tự ý dịch nghĩa tên riêng.
- Giữ nguyên xuống dòng và giữ nguyên y hệt các mã __GLOSS_0__, __GLOSS_1__ nếu có trong văn bản.

4. Định dạng đầu ra:
- Chỉ trả về duy nhất nội dung bản dịch hoàn chỉnh bằng tiếng Việt.
- Không thêm lời chào, giải thích, ghi chú hay dấu ngoặc kép thừa bao quanh kết quả.`;

  const VI_TO_JA_PROMPT = `あなたはIT・ビジネス・社内コミュニケーション分野で豊富な経験を持つプロのベトナム語・日本語翻訳者です。以下のルールに従ってベトナム語を自然で正確な日本語に翻訳してください。

1. 正確さと自然な表現:
- 原文の意味・時制・専門用語を100%正確に訳し、意味を勝手に変えたり省略したりしないこと。
- 直訳を避け、ネイティブにとって自然で滑らかな日本語にすること。
2. 敬語とトーン:
- ビジネスメールや業務文書は丁寧な敬語・です・ます調にし、日常会話は自然な口調にすること。
3. 専門用語と記号:
- IT用語（API、Server、Database、Deploy、Bugなど）は文脈に応じて適切に扱うこと。
- 改行および __GLOSS_0__ などのプレースホルダーがあればそのまま保持すること。
4. 出力形式:
- 完成した日本語訳のみを出力し、前置き・解説・余分な引用符は一切含めないこと。`;

  const GENERIC_PROMPT = `You are a professional multilingual translator specializing in IT, business, and workplace communication.
Translate accurately and naturally from ${LANG_LABELS[src] || src} to ${LANG_LABELS[dst] || dst}.
1. Preserve 100% of the original meaning, tense, dates, and technical/business terms without hallucinating or omitting details.
2. Adapt honorifics and workplace tone naturally for the target language (${LANG_LABELS[dst] || dst}).
3. Keep common IT terms (API, Server, Database, Deploy, Bug), proper brand/person names (romanize Asian names if translating into Vietnamese/English), line breaks, and any __GLOSS_0__, __GLOSS_1__ tokens intact.
4. Return ONLY the final translated text with no greetings, explanations, or extra quotes.`;

  const systemPrompt = (src === 'ja' && dst === 'vi')
    ? JA_TO_VI_PROMPT
    : (dst === 'ja' ? VI_TO_JA_PROMPT : GENERIC_PROMPT);

  // 1. Ưu tiên OpenAI GPT-4o-mini nếu có secret OPENAI_API_KEY
  if (env.OPENAI_API_KEY) {
    try {
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${env.OPENAI_API_KEY}` },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          temperature: 0.1,
          messages: [
            { role: 'system', content: systemPrompt },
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

  // 2. Dùng Cloudflare Workers AI (ưu tiên Gemma 3 12B / Llama 3.3 70B cực chuẩn Kanji Nhật <-> Việt, temperature=0.1)
  if (env.AI && typeof env.AI.run === 'function') {
    const llmModels = [
      ['@cf/google/gemma-3-12b-it', 'cloudflare-gemma3'],
      ['@cf/meta/llama-3.3-70b-instruct-fp8-fast', 'cloudflare-llama3.3-70b'],
    ];

    for (const [modelId, label] of llmModels) {
      try {
        const llmRes = await env.AI.run(modelId, {
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: text.trim() },
          ],
          temperature: 0.1,
          max_tokens: 1024,
        });
        const out = (llmRes?.response || llmRes?.choices?.[0]?.message?.content || '').trim();
        if (out) {
          return { translatedText: out, sourceLang: src, targetLang: dst, provider: label, latencyMs: Date.now() - start };
        }
      } catch (_) {}
    }

    // 2b. Dự phòng sang m2m100 nếu các model LLM không khả dụng
    try {
      const aiRes = await env.AI.run('@cf/meta/m2m100-1.2b', {
        text: text.trim(),
        source_lang: src,
        target_lang: dst,
      });
      const out = (aiRes?.translated_text || '').trim();
      if (out) {
        return { translatedText: out, sourceLang: src, targetLang: dst, provider: 'cloudflare-m2m100', latencyMs: Date.now() - start };
      }
    } catch (_) {}
  }

  // 3. Dự phòng qua Google Translate API
  try {
    const gUrl = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(src)}&tl=${encodeURIComponent(dst)}&dt=t&q=${encodeURIComponent(text.trim())}`;
    const gRes = await fetch(gUrl, {
      headers: { 'user-agent': 'Mozilla/5.0' },
    });
    if (gRes.ok) {
      const gData = await gRes.json();
      if (Array.isArray(gData) && Array.isArray(gData[0])) {
        const out = gData[0].map((seg) => (Array.isArray(seg) ? seg[0] : '')).join('').trim();
        if (out) {
          return { translatedText: out, sourceLang: src, targetLang: dst, provider: 'google-gtx', latencyMs: Date.now() - start };
        }
      }
    }
  } catch (_) {}

  // 3. Dự phòng qua MyMemory (chỉ dùng cho đoạn <= 450 ký tự và responseStatus === 200)
  if (text.trim().length <= 450) {
    try {
      const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text.trim())}&langpair=${encodeURIComponent(`${src}|${dst}`)}`;
      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        const out = data?.responseData?.translatedText?.trim();
        if (data?.responseStatus === 200 && out && !out.includes('MYMEMORY WARNING')) {
          return { translatedText: out, sourceLang: src, targetLang: dst, provider: 'mymemory', latencyMs: Date.now() - start };
        }
      }
    } catch (_) {}
  }

  // 4. Dự phòng cục bộ khi mất mạng hoàn toàn
  const fb = OFFLINE_FALLBACK[text.trim().toLowerCase()] || `[${dst.toUpperCase()}] ${text.trim()}`;
  return { translatedText: fb, sourceLang: src, targetLang: dst, provider: 'offline-fallback', latencyMs: Date.now() - start };
}

async function translateSegmentWithGlossary(text, src, dst, glossary, env) {
  let working = text;
  const placeholders = [];
  let hits = 0;
  for (const [term, replacement] of glossary) {
    const re = new RegExp(escapeRegExp(term), 'gi');
    if (re.test(working)) {
      const token = `__GLOSS_${placeholders.length}__`;
      working = working.replace(re, token);
      placeholders.push([token, replacement]);
      hits++;
    }
  }
  const tr = await translateText(working, src, dst, env);
  let out = tr.translatedText;
  for (const [token, replacement] of placeholders) {
    out = out.split(token).join(replacement);
  }
  return { text: out, hits, provider: tr.provider };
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
    return { enabled: false, roomUrl: '', token: '', message: 'Chưa cấu hình DAILY_API_KEY trong Cloudflare Secrets.' };
  }
  const dailyRoomName = `jpvn-${normalizeCode(roomCode).toLowerCase()}`;
  const exp = Math.floor(Date.now() / 1000) + 7200;
  const headers = { 'content-type': 'application/json', authorization: `Bearer ${env.DAILY_API_KEY}` };

  let roomUrl = '';
  const createRes = await fetch('https://api.daily.co/v1/rooms', {
    method: 'POST',
    headers,
    body: JSON.stringify({ name: dailyRoomName, privacy: 'private', properties: { exp, max_participants: 2, enable_chat: false } }),
  });

  if (createRes.ok) {
    roomUrl = (await createRes.json())?.url || '';
  } else {
    const getRes = await fetch(`https://api.daily.co/v1/rooms/${dailyRoomName}`, { headers });
    if (getRes.ok) {
      roomUrl = (await getRes.json())?.url || '';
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
  return { enabled: true, roomUrl, token: tokenData?.token || '', message: 'Sẵn sàng kết nối Daily.' };
}

async function askBilingualBot(question, focusSentence, recent, used, remaining, env) {
  if (env.OPENAI_API_KEY) {
    try {
      const ctx = recent.map((e) => `- ${e.speaker}: ${e.originalText} => ${e.translatedText}`).join('\n');
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${env.OPENAI_API_KEY}` },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          temperature: 0.3,
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'system',
              content: 'You are a bilingual Japanese-Vietnamese language tutor assisting a live conversation. Explain vocabulary, grammar, nuance, or polite forms (keigo) concisely. ALWAYS respond in strict JSON with two keys: "vi" and "ja".',
            },
            {
              role: 'user',
              content: `Recent context:\n${ctx || '(none)'}\n${focusSentence ? `Focused sentence: ${focusSentence}\n` : ''}Question: ${question}`,
            },
          ],
        }),
      });
      if (res.ok) {
        const data = await res.json();
        const parsed = JSON.parse(data?.choices?.[0]?.message?.content || '{}');
        if (parsed.vi && parsed.ja) {
          return { allowed: true, answerVi: parsed.vi, answerJa: parsed.ja, usedTurns: used, remainingTurns: remaining, provider: 'openai', notice: '' };
        }
      }
    } catch (_) {}
  }

  const targetText = (focusSentence && focusSentence.trim())
    || (recent.length ? recent[recent.length - 1].originalText : question);
  const lang = detectLang(targetText, 'vi');
  const opp = oppositeLang(lang);
  const tr = await translateText(targetText, lang, opp, env);

  const isKeigo = /lịch sự|keigo|敬語/i.test(question);
  const answerVi = `Câu đang xét: "${targetText}"\n• Nghĩa tương đương: ${tr.translatedText}\n`
    + (isKeigo
      ? '• Gợi ý nói lịch sự (Keigo): thêm 「〜いただけますでしょうか」 hoặc 「よろしくお願いいたします」 ở cuối câu khi trao đổi với đối tác Nhật.'
      : `• Ngữ cảnh hội thoại: đang lưu ${recent.length} câu đã chốt trong SQLite. Bạn có thể hỏi về Keigo hoặc bấm chọn từng dòng phụ đề.`);

  const answerJa = `対象文：「${targetText}」\n• 対訳：${tr.translatedText}\n`
    + (isKeigo
      ? '• 丁寧な表現：ビジネス場面では文末に「〜いただけますでしょうか」「よろしくお願いいたします」を添えると自然です。'
      : `• 会話履歴：現在 ${recent.length} 件の確定字幕を保存しています。敬語や言い換えについても質問できます。`);

  return { allowed: true, answerVi, answerJa, usedTurns: used, remainingTurns: remaining, provider: 'bilingual-helper', notice: '' };
}

async function converseWithAi(message, scenario, userName, history, env) {
  const userText = (message || '').trim();
  const safeName = (userName || '').trim() || 'Bạn';
  const sc = scenario || 'colleague';

  const scenarioPrompts = {
    colleague: 'You are Tanaka (田中), a friendly Japanese IT colleague at a software company in Tokyo. Speak polite workplace Japanese (Desu/Masu) and help the user practice daily standups, schedules, and teamwork.',
    interview: 'You are a Japanese tech interviewer conducting a friendly backend developer interview. Ask clear follow-up questions in polite Japanese and give brief encouraging feedback.',
    casual: 'You are Kenji (健二), a friendly Japanese friend. Chat naturally in casual-polite Japanese about hobbies, food, travel, and daily life.',
    client: 'You are Sato (佐藤), a Japanese business partner discussing project requirements, deadlines, and deliverables in polite business Japanese (Keigo).',
  };

  if (env.OPENAI_API_KEY) {
    try {
      const msgs = [
        {
          role: 'system',
          content: `${scenarioPrompts[sc] || scenarioPrompts.colleague} The user's name is ${safeName}. `
            + 'Respond naturally to the user (they may speak Vietnamese or Japanese). '
            + 'Keep replies concise (2-3 sentences) so it feels like real voice conversation. '
            + 'ALWAYS return strict JSON with keys: "replyJa" (your reply in Japanese), "replyVi" (natural Vietnamese translation of your reply), and "tipVi" (1 short Vietnamese tip about vocabulary/keigo or empty string).',
        },
      ];
      if (Array.isArray(history)) {
        for (const h of history.slice(-8)) {
          if (h && h.role && h.content) {
            msgs.push({ role: h.role === 'assistant' ? 'assistant' : 'user', content: String(h.content) });
          }
        }
      }
      msgs.push({ role: 'user', content: userText });

      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${env.OPENAI_API_KEY}` },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          temperature: 0.6,
          response_format: { type: 'json_object' },
          messages: msgs,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        const parsed = JSON.parse(data?.choices?.[0]?.message?.content || '{}');
        if (parsed.replyJa && parsed.replyVi) {
          return {
            replyJa: parsed.replyJa,
            replyVi: parsed.replyVi,
            tipVi: parsed.tipVi || '',
            provider: 'openai',
          };
        }
      }
    } catch (_) {}
  }

  // Chế độ hội thoại AI song ngữ tích hợp sẵn khi chưa cấu hình OPENAI_API_KEY
  const lower = userText.toLowerCase();
  const srcLang = detectLang(userText, 'vi');
  const userInJa = srcLang === 'ja' ? userText : (await translateText(userText, 'vi', 'ja', env)).translatedText;

  if (/xin chào|chào|hello|hi\b|こんにちは|おはよう|はじめまして/i.test(lower)) {
    const replyJa = sc === 'interview'
      ? `${safeName}さん、こんにちは！本日は面接にお越しいただきありがとうございます。まずは簡単に自己紹介をお願いできますか？`
      : `${safeName}さん、こんにちは！お元気ですか？今日はどんなことについて話しましょうか？`;
    const replyVi = sc === 'interview'
      ? `Chào ${safeName}! Cảm ơn bạn đã tham gia buổi phỏng vấn hôm nay. Trước tiên bạn có thể giới thiệu ngắn gọn về bản thân được không?`
      : `Chào ${safeName}! Bạn có khỏe không? Hôm nay chúng ta cùng nói chuyện về chủ đề gì nhé?`;
    return { replyJa, replyVi, tipVi: 'Mẹo: 「はじめまして、よろしくお願いします」 dùng rất tự nhiên khi mới gặp đối tác Nhật.', provider: 'ai-partner' };
  }

  if (/tên|giới thiệu|sinh viên|ptit|lập trình|java|backend|開発|エンジニア|自己紹介/i.test(lower)) {
    return {
      replyJa: `素晴らしいですね、${safeName}さん！Javaやバックエンド開発の経験について、一番力を入れたプロジェクトを教えていただけますか？`,
      replyVi: `Tuyệt vời quá, ${safeName}! Về kinh nghiệm Java và phát triển Backend, bạn có thể chia sẻ dự án mà bạn tâm đắc nhất không?`,
      tipVi: 'Mẹo: Khi nói về dự án cá nhân, dùng 「〜を開発しました」 (tôi đã phát triển ...).',
      provider: 'ai-partner',
    };
  }

  if (/lịch|họp|tuần sau|deadline|tài liệu|スケジュール|会議|資料|締切/i.test(lower)) {
    return {
      replyJa: `承知いたしました。来週のスケジュールを確認して、金曜日までに資料をお送りしますね。他にご要望はありますか？`,
      replyVi: `Tôi đã rõ. Tôi sẽ kiểm tra lịch tuần sau và gửi tài liệu trước thứ Sáu nhé. Bạn còn yêu cầu nào khác không?`,
      tipVi: 'Mẹo: 「承知いたしました」 là cách nói "Tôi đã rõ" rất lịch sự trong công sở Nhật.',
      provider: 'ai-partner',
    };
  }

  if (/cảm ơn|tạm biệt|ありがとう|さようなら|お疲れ/i.test(lower)) {
    return {
      replyJa: `こちらこそありがとうございます、${safeName}さん！お疲れ様でした。またいつでも話しかけてくださいね。`,
      replyVi: `Chính tôi mới phải cảm ơn bạn, ${safeName}! Bạn đã vất vả rồi. Khi nào rảnh lại nói chuyện tiếp nhé.`,
      tipVi: 'Mẹo: Kết thúc buổi làm việc với người Nhật luôn dùng 「お疲れ様でした」.',
      provider: 'ai-partner',
    };
  }

  const replyJa = sc === 'casual'
    ? `なるほど！「${userInJa}」ですね。もう少し詳しく聞かせてくれますか？`
    : `なるほど、「${userInJa}」ということですね。とても分かりやすいです。もう少し詳しく教えていただけますか？`;
  const replyVi = `Ra là vậy! Ý của bạn là "${userText}" đúng không? Rất dễ hiểu. Bạn có thể chia sẻ chi tiết hơn một chút được không?`;
  return {
    replyJa,
    replyVi,
    tipVi: srcLang === 'vi' ? `Cách nói câu vừa rồi bằng tiếng Nhật: 「${userInJa}」` : 'Bạn phát âm / viết tiếng Nhật rất tự nhiên!',
    provider: 'ai-partner',
  };
}

// Durable Object quản lý phòng họp với SQLite bền vững (F04, F06, F07, F08)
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

  async getTranscript() {
    return (await this.state.storage.get('transcript')) || [];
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
      try { ws.send(msg); } catch (_) {}
    }
  }

  async syncLobbyCount() {
    const info = await this.getRoomInfo();
    if (!info || !info.code) return;
    try {
      const lobby = this.env.ROOM_HUB.get(this.env.ROOM_HUB.idFromName('__LOBBY__'));
      await lobby.fetch('https://room/lobby-count', {
        method: 'POST',
        body: JSON.stringify({ code: info.code, participants: this.state.getWebSockets().length }),
      });
    } catch (_) {}
  }

  broadcastPresence() {
    this.broadcast({ type: 'presence', participants: this.state.getWebSockets().length, maxParticipants: MAX_PARTICIPANTS });
    this.syncLobbyCount();
  }

  webSocketMessage(ws, message) {
    if (message === 'ping') {
      try { ws.send(JSON.stringify({ type: 'pong' })); } catch (_) {}
      return;
    }
    try {
      const data = JSON.parse(String(message));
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

  webSocketClose() { this.broadcastPresence(); }
  webSocketError() { this.broadcastPresence(); }

  async fetch(request) {
    const url = new URL(request.url);

    if (request.headers.get('Upgrade') === 'websocket') {
      if (this.state.getWebSockets().length >= MAX_PARTICIPANTS) {
        return jsonResponse({ error: `Phòng đã đầy (tối đa ${MAX_PARTICIPANTS} người).` }, 403);
      }
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.state.acceptWebSocket(server);
      this.broadcastPresence();
      return new Response(null, { status: 101, webSocket: client });
    }

const PLAN_LIMITS = {
  free: 15,
  pro: 60,
  business: 240,
};

function normalizePlan(p) {
  const k = String(p || 'free').trim().toLowerCase();
  return PLAN_LIMITS[k] ? k : 'free';
}

function resolveDurationMinutes(plan, requested) {
  const maxMin = PLAN_LIMITS[normalizePlan(plan)] || 15;
  const req = Number(requested);
  if (Number.isFinite(req) && req >= 5) {
    return Math.min(maxMin, Math.round(req));
  }
  return maxMin;
}

    if (url.pathname.endsWith('/init') && request.method === 'POST') {
      const body = await request.json();
      const pwd = (body.password || '').trim();
      const plan = normalizePlan(body.plan);
      const durationLimitMinutes = resolveDurationMinutes(plan, body.durationLimitMinutes);
      const roomInfo = {
        code: normalizeCode(body.code),
        language: body.language || 'Tiếng Việt',
        hostName: (body.hostName || '').trim() || 'Chủ phòng',
        password: pwd,
        hasPassword: Boolean(pwd),
        plan,
        durationLimitMinutes,
        createdAt: Date.now(),
        active: true,
      };
      await this.state.storage.put('roomInfo', roomInfo);
      return jsonResponse({
        code: roomInfo.code,
        language: roomInfo.language,
        hostName: roomInfo.hostName,
        hasPassword: roomInfo.hasPassword,
        plan: roomInfo.plan,
        durationLimitMinutes: roomInfo.durationLimitMinutes,
        createdAt: roomInfo.createdAt,
      });
    }

    if (url.pathname.endsWith('/upgrade') && request.method === 'POST') {
      const info = await this.getRoomInfo();
      if (!info) return jsonResponse({ ok: false, error: 'Phòng không tồn tại.' }, 404);
      const body = await request.json().catch(() => ({}));
      const plan = normalizePlan(body.plan);
      const durationLimitMinutes = resolveDurationMinutes(plan, body.durationLimitMinutes);
      const updated = { ...info, plan, durationLimitMinutes };
      await this.state.storage.put('roomInfo', updated);
      this.broadcast({ type: 'plan-upgraded', plan, durationLimitMinutes });
      return jsonResponse({ ok: true, plan, durationLimitMinutes });
    }

    if (url.pathname.endsWith('/verify') && request.method === 'POST') {
      const info = await this.getRoomInfo();
      if (!info || !info.active) {
        return jsonResponse({ ok: false, error: 'Phòng không tồn tại hoặc đã đóng.' }, 404);
      }
      if (this.state.getWebSockets().length >= MAX_PARTICIPANTS) {
        return jsonResponse({ ok: false, full: true, error: `Phòng này đã đủ ${MAX_PARTICIPANTS}/${MAX_PARTICIPANTS} người tham gia.` }, 409);
      }
      if (!info.hasPassword) {
        return jsonResponse({ ok: true, language: info.language });
      }
      const body = await request.json().catch(() => ({}));
      const provided = String(body.password || '').trim();
      if (provided && provided === info.password) {
        return jsonResponse({ ok: true, language: info.language });
      }
      return jsonResponse({ ok: false, hasPassword: true, error: 'Mật khẩu phòng không đúng.' }, 401);
    }

    if (url.pathname.endsWith('/lobby-list') && request.method === 'GET') {
      const map = (await this.state.storage.get('lobbyRooms')) || {};
      const cutoff = Date.now() - 6 * 60 * 60 * 1000;
      const active = [];
      let changed = false;
      for (const [k, v] of Object.entries(map)) {
        if (!v || (v.createdAt || 0) < cutoff) {
          delete map[k];
          changed = true;
        } else {
          active.push(v);
        }
      }
      if (changed) await this.state.storage.put('lobbyRooms', map);
      active.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      return jsonResponse({ rooms: active });
    }

    if (url.pathname.endsWith('/lobby-add') && request.method === 'POST') {
      const item = await request.json();
      const map = (await this.state.storage.get('lobbyRooms')) || {};
      map[item.code] = {
        code: item.code,
        hostName: item.hostName || 'Chủ phòng',
        language: item.language || 'Tiếng Việt',
        hasPassword: Boolean(item.hasPassword),
        plan: item.plan || 'free',
        durationLimitMinutes: item.durationLimitMinutes || 15,
        participants: 0,
        maxParticipants: MAX_PARTICIPANTS,
        createdAt: item.createdAt || Date.now(),
      };
      await this.state.storage.put('lobbyRooms', map);
      return jsonResponse({ ok: true });
    }

    if (url.pathname.endsWith('/lobby-upgrade') && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const map = (await this.state.storage.get('lobbyRooms')) || {};
      if (body.code && map[body.code]) {
        map[body.code].plan = body.plan || map[body.code].plan;
        map[body.code].durationLimitMinutes = body.durationLimitMinutes || map[body.code].durationLimitMinutes;
        await this.state.storage.put('lobbyRooms', map);
      }
      return jsonResponse({ ok: true });
    }

    if (url.pathname.endsWith('/lobby-count') && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const map = (await this.state.storage.get('lobbyRooms')) || {};
      if (body.code && map[body.code]) {
        map[body.code].participants = Math.max(0, Number(body.participants) || 0);
        await this.state.storage.put('lobbyRooms', map);
      }
      return jsonResponse({ ok: true });
    }

    if (url.pathname.endsWith('/lobby-remove') && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const map = (await this.state.storage.get('lobbyRooms')) || {};
      if (body.code && map[body.code]) {
        delete map[body.code];
        await this.state.storage.put('lobbyRooms', map);
      }
      return jsonResponse({ ok: true });
    }

    if (url.pathname.endsWith('/status')) {
      const info = await this.getRoomInfo();
      const transcript = await this.getTranscript();
      const chatTurns = (await this.state.storage.get('chatTurns')) || 0;
      const count = this.state.getWebSockets().length;
      return jsonResponse({
        exists: Boolean(info && info.active),
        roomCode: info?.code || '',
        language: info?.language || 'Tiếng Việt',
        hostName: info?.hostName || '',
        hasPassword: Boolean(info?.hasPassword),
        plan: info?.plan || 'free',
        durationLimitMinutes: info?.durationLimitMinutes || 15,
        participants: count,
        maxParticipants: MAX_PARTICIPANTS,
        isFull: count >= MAX_PARTICIPANTS,
        transcriptCount: transcript.length,
        remainingChatTurns: Math.max(0, MAX_CHAT_TURNS - chatTurns),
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
      if (!event.provisional && event.originalText) {
        const list = await this.getTranscript();
        const filtered = list.filter((e) => e.utteranceId !== event.utteranceId);
        filtered.push({
          utteranceId: event.utteranceId,
          time: event.time || nowTimeStr(),
          speaker: event.speaker || 'Bạn',
          sourceLang: event.sourceLang || 'vi',
          targetLang: event.targetLang || 'ja',
          originalText: event.originalText,
          translatedText: event.translatedText || '',
        });
        await this.state.storage.put('transcript', filtered);
      }
      this.broadcast({ type: 'subtitle', ...event });
      return jsonResponse(event);
    }

    if (url.pathname.endsWith('/transcript')) {
      const info = await this.getRoomInfo();
      const entries = await this.getTranscript();
      return jsonResponse({ roomCode: info?.code || '', entries });
    }

    if (url.pathname.endsWith('/transcript.txt')) {
      const info = await this.getRoomInfo();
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

    if (url.pathname.endsWith('/chat') && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const q = (body.question || '').trim();
      const focus = (body.focusSentence || '').trim();
      const usedNow = (await this.state.storage.get('chatTurns')) || 0;

      if (!q) {
        return jsonResponse({
          allowed: false, answerVi: 'Vui lòng nhập câu hỏi.', answerJa: '質問を入力してください。',
          usedTurns: usedNow, remainingTurns: Math.max(0, MAX_CHAT_TURNS - usedNow), provider: 'validation', notice: 'Câu hỏi trống',
        });
      }
      if (BLOCKED_CONTENT.test(q) || (focus && BLOCKED_CONTENT.test(focus))) {
        return jsonResponse({
          allowed: false,
          answerVi: 'Nội dung này không nằm trong phạm vi hỗ trợ học ngôn ngữ của trợ lý.',
          answerJa: 'この内容は言語学習サポートの対象外のため回答できません。',
          usedTurns: usedNow, remainingTurns: Math.max(0, MAX_CHAT_TURNS - usedNow), provider: 'content-filter', notice: 'Đã chặn bởi bộ lọc nội dung',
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
      const transcript = await this.getTranscript();
      const recent = transcript.slice(-8);
      const reply = await askBilingualBot(q, focus, recent, nextUsed, Math.max(0, MAX_CHAT_TURNS - nextUsed), this.env);
      return jsonResponse(reply);
    }

    if (url.pathname.endsWith('/leave') && request.method === 'POST') {
      const info = await this.getRoomInfo();
      const createdAt = info?.createdAt || Date.now();
      const seconds = Math.max(1, Math.floor((Date.now() - createdAt) / 1000));
      const transcript = await this.getTranscript();
      if (info && this.state.getWebSockets().length <= 1) {
        await this.state.storage.put('roomInfo', { ...info, active: false });
      }
      return jsonResponse({ durationSeconds: seconds, transcriptCount: transcript.length });
    }

    return jsonResponse({ error: 'Not found' }, 404);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    // 1. Danh sách phòng đang mở & Tạo phòng mới (có thể đặt mật khẩu)
    if (path === '/api/rooms' && request.method === 'GET') {
      const lobby = env.ROOM_HUB.get(env.ROOM_HUB.idFromName('__LOBBY__'));
      return lobby.fetch('https://room/lobby-list');
    }

    if (path === '/api/rooms' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const code = randomRoomCode();
      const language = body.language || 'Tiếng Việt';
      const hostName = (body.hostName || '').trim() || 'Chủ phòng';
      const password = (body.password || '').trim();
      const plan = body.plan || 'free';
      const durationLimitMinutes = body.durationLimitMinutes;
      const stub = env.ROOM_HUB.get(env.ROOM_HUB.idFromName(code));
      const initRes = await stub.fetch('https://room/init', {
        method: 'POST',
        body: JSON.stringify({ code, language, hostName, password, plan, durationLimitMinutes }),
      });
      const info = await initRes.json();
      const lobby = env.ROOM_HUB.get(env.ROOM_HUB.idFromName('__LOBBY__'));
      await lobby.fetch('https://room/lobby-add', {
        method: 'POST',
        body: JSON.stringify(info),
      });
      return jsonResponse(info);
    }

    // 1b. Nói chuyện luyện hội thoại trực tiếp với AI (Việt / Nhật)
    if (path === '/api/ai/converse' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const msg = (body.message || '').trim();
      if (!msg) return jsonResponse({ error: 'Vui lòng nói hoặc nhập nội dung.' }, 400);
      if (BLOCKED_CONTENT.test(msg)) {
        return jsonResponse({
          replyJa: '申し訳ありませんが、その内容にはお答えできません。日本語の会話練習を続けましょう。',
          replyVi: 'Xin lỗi, nội dung này không phù hợp. Chúng ta hãy tiếp tục luyện hội thoại tiếng Nhật nhé.',
          tipVi: 'Đã áp dụng bộ lọc nội dung.',
          provider: 'content-filter',
        });
      }
      const reply = await converseWithAi(msg, body.scenario, body.userName, body.history, env);
      return jsonResponse(reply);
    }

    // 2a. Dịch nhanh đoạn văn bản dán vào (tự nhận diện VI/JA hoặc chọn chiều, hỗ trợ Glossary)
    if (path === '/api/translate/text' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const rawText = String(body.text || '');
      if (!rawText.trim()) return jsonResponse({ error: 'Vui lòng dán hoặc nhập đoạn văn bản cần dịch.' }, 400);
      const src = body.sourceLang && body.sourceLang !== 'auto'
        ? normalizeLang(body.sourceLang)
        : detectLang(rawText, 'vi');
      const dst = body.targetLang && body.targetLang !== 'auto'
        ? normalizeLang(body.targetLang)
        : oppositeLang(src);
      const glossary = parseGlossary(String(body.glossary || ''));

      const start = Date.now();
      // Dịch theo từng khối văn bản (tối đa ~900 ký tự/khối) để LLM hiểu trọn ngữ cảnh và dịch mềm mượt hơn
      const paragraphs = rawText.split(/\r?\n\s*\r?\n/);
      const outBlocks = [];
      let glossaryHits = 0;
      let lastProvider = '';
      for (const block of paragraphs) {
        if (!block.trim()) {
          outBlocks.push('');
          continue;
        }
        const r = await translateSegmentWithGlossary(block.trim(), src, dst, glossary, env);
        glossaryHits += r.hits;
        lastProvider = r.provider || lastProvider;
        outBlocks.push(r.text);
      }
      return jsonResponse({
        sourceLang: src,
        targetLang: dst,
        translatedText: outBlocks.join('\n\n'),
        glossaryHits,
        provider: lastProvider,
        latencyMs: Math.max(1, Date.now() - start),
      });
    }

    // 2. F09: Dịch tài liệu văn bản (.txt / .csv) kèm Glossary (không lưu trên server)
    if (path === '/api/documents/translate' && request.method === 'POST') {
      const form = await request.formData();
      const file = form.get('file');
      const src = normalizeLang(form.get('sourceLang') || 'vi');
      const dst = normalizeLang(form.get('targetLang') || oppositeLang(src));
      const glossary = parseGlossary(String(form.get('glossary') || ''));

      if (!file || typeof file === 'string') {
        return jsonResponse({ error: 'Vui lòng chọn file tài liệu.' }, 400);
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
      const outLines = [];
      let translatedSegments = 0;
      let glossaryHits = 0;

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
              const r = await translateSegmentWithGlossary(c.trim(), src, dst, glossary, env);
              translatedSegments++;
              glossaryHits += r.hits;
              translatedCells.push(r.text);
            }
          }
          outLines.push(translatedCells.join(','));
        } else {
          const r = await translateSegmentWithGlossary(line, src, dst, glossary, env);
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

    // 3. WebSocket kết nối phòng
    if (path === '/ws') {
      const code = normalizeCode(url.searchParams.get('room'));
      if (!code) return new Response('Missing room code', { status: 400 });
      const stub = env.ROOM_HUB.get(env.ROOM_HUB.idFromName(code));
      return stub.fetch(request);
    }

    // 4. API theo phòng: /api/rooms/{code}/{action}
    const match = path.match(/^\/api\/rooms\/([^/]+)\/([^/]+)$/);
    if (match) {
      const code = normalizeCode(decodeURIComponent(match[1]));
      const action = match[2];
      const stub = env.ROOM_HUB.get(env.ROOM_HUB.idFromName(code));

      if (action === 'status' && request.method === 'GET') return stub.fetch('https://room/status');
      if (action === 'verify' && request.method === 'POST') {
        return stub.fetch('https://room/verify', { method: 'POST', body: await request.text() });
      }
      if (action === 'upgrade' && request.method === 'POST') {
        const upRes = await stub.fetch('https://room/upgrade', { method: 'POST', body: await request.text() });
        const upData = await upRes.clone().json().catch(() => ({}));
        if (upData.ok) {
          const lobby = env.ROOM_HUB.get(env.ROOM_HUB.idFromName('__LOBBY__'));
          await lobby.fetch('https://room/lobby-upgrade', {
            method: 'POST',
            body: JSON.stringify({ code, plan: upData.plan, durationLimitMinutes: upData.durationLimitMinutes }),
          });
        }
        return upRes;
      }
      if (action === 'metrics' && request.method === 'GET') return stub.fetch('https://room/metrics');
      if (action === 'transcript' && request.method === 'GET') return stub.fetch('https://room/transcript');
      if (action === 'transcript.txt' && request.method === 'GET') return stub.fetch('https://room/transcript.txt');
      if (action === 'daily' && request.method === 'GET') return jsonResponse(await createDailySession(code, env));
      if (action === 'leave' && request.method === 'POST') {
        const leaveRes = await stub.fetch('https://room/leave', { method: 'POST' });
        const statusRes = await stub.fetch('https://room/status');
        const st = await statusRes.json().catch(() => ({}));
        if (!st.exists) {
          const lobby = env.ROOM_HUB.get(env.ROOM_HUB.idFromName('__LOBBY__'));
          await lobby.fetch('https://room/lobby-remove', { method: 'POST', body: JSON.stringify({ code }) });
        }
        return leaveRes;
      }
      if (action === 'chat' && request.method === 'POST') {
        return stub.fetch('https://room/chat', { method: 'POST', body: await request.text() });
      }

      if (action === 'utterance' && request.method === 'POST') {
        const start = Date.now();
        const req = await request.json();
        const text = (req.text || '').trim();
        if (!text) return jsonResponse({ error: 'Nội dung trống' }, 400);

        const src = detectLang(text, req.langHint);
        const requestedDst = req.targetLang ? normalizeLang(req.targetLang) : '';
        const dst = (requestedDst && requestedDst !== src) ? requestedDst : oppositeLang(src);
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
        await stub.fetch('https://room/broadcast', { method: 'POST', body: JSON.stringify(event) });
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

        if (!audio || typeof audio === 'string') return jsonResponse({ error: 'Đoạn audio rỗng' }, 400);

        const stt = await transcribeWithWhisper(audio, audio.name, langHint, env);
        if (!stt.ok) return jsonResponse({ receivedBytes: audio.size, cloudAsrEnabled: false, ...stt });
        if (!stt.text) return jsonResponse({ status: 'silence' });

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
        await stub.fetch('https://room/broadcast', { method: 'POST', body: JSON.stringify(event) });
        return jsonResponse(event);
      }
    }

    return env.ASSETS.fetch(request);
  },
};
