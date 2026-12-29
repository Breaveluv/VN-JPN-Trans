package vn.jpvn.translate.translation;

import com.fasterxml.jackson.databind.JsonNode;
import java.net.URI;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestTemplate;
import vn.jpvn.translate.config.JpVnProperties;
import vn.jpvn.translate.speech.LanguageDetector;

/**
 * Dịch vụ dịch hai chiều Nhật ↔ Việt (F03).
 * Ưu tiên OpenAI GPT-4o-mini nếu có OPENAI_API_KEY, nếu không sẽ dùng MyMemory miễn phí.
 */
@Service
public class TranslationService {

    private static final Logger log = LoggerFactory.getLogger(TranslationService.class);

    public record TranslationResult(
            String translatedText,
            String sourceLang,
            String targetLang,
            String tone,
            String provider,
            long latencyMs) {
        public TranslationResult(String translatedText, String sourceLang, String targetLang, String provider, long latencyMs) {
            this(translatedText, sourceLang, targetLang, "polite", provider, latencyMs);
        }
    }

    private static final Pattern CODE_FENCE_RE = Pattern.compile("^```[a-zA-Z0-9_-]*\\s*\\r?\\n([\\s\\S]*?)\\r?\\n```$");
    private static final Pattern PREFIX_RE = Pattern.compile("^(?:Bản dịch|Translation|Translated text|Kết quả|日本語訳)\\s*[:：]\\s*", Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);
    private static final Pattern STUTTER_RE = Pattern.compile("\\b(\\p{L}+)(?:\\s+\\1){2,}\\b", Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CHARACTER_CLASS);
    private static final Map<String, Pattern> SPOKEN_FILLER_RE = Map.of(
            "vi", Pattern.compile("^(?:(?:ừm|ờm|à|ờ|ơ)(?:[\\s,.;:…]+|$))+", Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE),
            "ja", Pattern.compile("^(?:(?:えーと|えっと|あのー|あのう|まあ)(?:[、,.\\s…]+|$))+"),
            "en", Pattern.compile("^(?:(?:um+|uh+|er+|ah+)(?:[\\s,.;:…]+|$))+", Pattern.CASE_INSENSITIVE),
            "ko", Pattern.compile("^(?:(?:음+|어+)(?:[\\s,.;:…]+|$))+"),
            "zh", Pattern.compile("^(?:(?:那个|嗯+|呃+)(?:[，,.\\s…]+|$))+")
    );

    private static final Map<String, String> OFFLINE_FALLBACK = Map.ofEntries(
            Map.entry("xin chào", "こんにちは"),
            Map.entry("cảm ơn", "ありがとうございます"),
            Map.entry("tạm biệt", "さようなら"),
            Map.entry("bạn có rảnh không", "お時間ありますか？"),
            Map.entry("こんにちは", "Xin chào"),
            Map.entry("ありがとうございます", "Cảm ơn bạn rất nhiều"),
            Map.entry("よろしくお願いします", "Rất mong được hợp tác với bạn")
    );

    private final JpVnProperties properties;
    private final RestTemplate restTemplate;
    private volatile boolean openAiAuthFailed = false;
    private volatile long openAiRateLimitedUntilMs = 0L;

    public TranslationService(JpVnProperties properties) {
        this.properties = properties;
        SimpleClientHttpRequestFactory rf = new SimpleClientHttpRequestFactory();
        rf.setConnectTimeout(4000);
        rf.setReadTimeout(15000);
        this.restTemplate = new RestTemplate(rf);
    }

    public record ContextTurn(String speaker, String originalText, String translatedText) {}

    public record MemoryExample(
            String sourceLang,
            String targetLang,
            String tone,
            String sourceText,
            String correctedText,
            String contextNote) {}

    public record MemoryRetrieval(MemoryExample exactMatch, List<MemoryExample> examples) {}

    public record TranslationOptions(
            List<ContextTurn> context,
            boolean spokenMode,
            List<MemoryExample> memoryExamples) {
        public static final TranslationOptions EMPTY = new TranslationOptions(List.of(), false, List.of());

        public TranslationOptions {
            context = context == null ? List.of() : List.copyOf(context);
            memoryExamples = memoryExamples == null ? List.of() : List.copyOf(memoryExamples);
        }
    }

    public TranslationResult translate(String text, String sourceLang, String targetLang) {
        return translate(text, sourceLang, targetLang, "polite", TranslationOptions.EMPTY);
    }

    public TranslationResult translateWithGlossary(
            String text,
            String sourceLang,
            String targetLang,
            String tone,
            Map<String, String> glossary) {
        return translateWithGlossary(text, sourceLang, targetLang, tone, glossary, TranslationOptions.EMPTY);
    }

    public TranslationResult translateWithGlossary(
            String text,
            String sourceLang,
            String targetLang,
            String tone,
            Map<String, String> glossary,
            TranslationOptions options) {
        if (glossary == null || glossary.isEmpty()) {
            return translate(text, sourceLang, targetLang, tone, options);
        }
        GlossaryProcessor.MaskedText masked = GlossaryProcessor.applyPlaceholders(text, glossary);
        TranslationResult res = translate(masked.maskedText(), sourceLang, targetLang, tone, options);
        String restored = GlossaryProcessor.restorePlaceholders(res.translatedText(), masked.placeholders());
        return new TranslationResult(restored, res.sourceLang(), res.targetLang(), res.tone(), res.provider(), res.latencyMs());
    }

    public TranslationResult translate(String text, String sourceLang, String targetLang, String tone) {
        return translate(text, sourceLang, targetLang, tone, TranslationOptions.EMPTY);
    }

    public TranslationResult translate(String text, String sourceLang, String targetLang, String tone, TranslationOptions options) {
        long start = System.currentTimeMillis();
        String src = LanguageDetector.normalize(sourceLang);
        String dst = (targetLang == null || targetLang.isBlank())
                ? LanguageDetector.opposite(src)
                : LanguageDetector.normalize(targetLang);
        String safeTone = normalizeTone(tone);
        TranslationOptions safeOpts = options == null ? TranslationOptions.EMPTY : options;

        if (text == null || text.isBlank()) {
            return new TranslationResult("", src, dst, safeTone, "empty", 0);
        }
        String trimmed = text.trim();
        if (safeOpts.spokenMode()) {
            trimmed = normalizeSpokenInput(trimmed, src);
        }
        if (src.equals(dst)) {
            return new TranslationResult(trimmed, src, dst, safeTone, "same-lang", 0);
        }

        MemoryRetrieval memLookup = retrieveMemoryExamples(trimmed, src, dst, safeTone, safeOpts.memoryExamples(), 3);
        if (memLookup.exactMatch() != null && !trimmed.contains("__GLOSS_")) {
            return new TranslationResult(
                    memLookup.exactMatch().correctedText(),
                    src, dst, safeTone, "translation-memory",
                    Math.max(0, System.currentTimeMillis() - start));
        }

        TranslationOptions enrichedOpts = new TranslationOptions(safeOpts.context(), safeOpts.spokenMode(), memLookup.examples());
        if (properties.hasOpenAiKey() && !openAiAuthFailed && System.currentTimeMillis() >= openAiRateLimitedUntilMs) {
            try {
                String out = cleanTranslationOutput(translateWithOpenAi(trimmed, src, dst, safeTone, enrichedOpts));
                if (!out.isBlank()) {
                    long elapsed = System.currentTimeMillis() - start;
                    log.info("OpenAI translate ({}->{}, tone={}) in {}ms", src, dst, safeTone, elapsed);
                    return new TranslationResult(out, src, dst, safeTone, "openai", elapsed);
                }
            } catch (Exception e) {
                String msg = e.getMessage() != null ? e.getMessage() : "";
                if (msg.contains("401") || msg.contains("403")) {
                    openAiAuthFailed = true;
                } else if (msg.contains("429")) {
                    openAiRateLimitedUntilMs = System.currentTimeMillis() + 60_000L;
                }
                log.warn("OpenAI translation failed, falling back: {}", msg);
            }
        }

        if (properties.getTranslation().isMymemoryEnabled()) {
            try {
                String gOut = translateWithGoogleGtx(trimmed, src, dst);
                if (!gOut.isBlank()) {
                    long elapsed = System.currentTimeMillis() - start;
                    log.info("Google GTX translate ({}->{}) in {}ms", src, dst, elapsed);
                    return new TranslationResult(gOut, src, dst, safeTone, "google-gtx", elapsed);
                }
            } catch (Exception e) {
                log.warn("Google GTX translation failed, trying MyMemory: {}", e.getMessage());
            }
            if (trimmed.length() <= 450) {
                try {
                    String out = translateWithMyMemory(trimmed, src, dst);
                    if (!out.isBlank() && !out.contains("MYMEMORY WARNING")) {
                        long elapsed = System.currentTimeMillis() - start;
                        log.info("MyMemory translate ({}->{}) in {}ms", src, dst, elapsed);
                        return new TranslationResult(out, src, dst, safeTone, "mymemory", elapsed);
                    }
                } catch (Exception e) {
                    log.warn("MyMemory translation failed, using offline fallback: {}", e.getMessage());
                }
            }
        }

        String fallback = OFFLINE_FALLBACK.getOrDefault(
                trimmed.toLowerCase(),
                "[" + dst.toUpperCase() + "] " + trimmed);
        return new TranslationResult(fallback, src, dst, safeTone, "offline-fallback", System.currentTimeMillis() - start);
    }

    public static String normalizeTone(String tone) {
        if (tone == null) return "polite";
        String t = tone.trim().toLowerCase();
        if ("keigo".equals(t) || "formal".equals(t)) return "keigo";
        if ("casual".equals(t)) return "casual";
        return "polite";
    }

    public static String normalizeSpokenInput(String text, String sourceLang) {
        if (text == null) return "";
        String original = text.replaceAll("\\s+", " ").trim();
        if (original.isEmpty()) return "";
        String lang = LanguageDetector.normalize(sourceLang);
        String cleaned = original;
        Pattern filler = SPOKEN_FILLER_RE.get(lang);
        if (filler != null) {
            cleaned = filler.matcher(cleaned).replaceFirst("").trim();
        }
        cleaned = STUTTER_RE.matcher(cleaned).replaceAll("$1").trim();
        return cleaned.isEmpty() ? original : cleaned;
    }

    public static String cleanTranslationOutput(String raw) {
        if (raw == null) return "";
        String s = raw.trim();
        Matcher fence = CODE_FENCE_RE.matcher(s);
        if (fence.matches()) {
            s = fence.group(1).trim();
        }
        s = PREFIX_RE.matcher(s).replaceFirst("").trim();
        if (s.length() >= 2 && s.startsWith("\"") && s.endsWith("\"")) {
            String inner = s.substring(1, s.length() - 1).trim();
            if (!inner.isEmpty() && !inner.contains("\"")) s = inner;
        } else if (s.length() >= 2 && s.startsWith("「") && s.endsWith("」")) {
            String inner = s.substring(1, s.length() - 1).trim();
            if (!inner.isEmpty() && !inner.contains("「") && !inner.contains("」")) s = inner;
        }
        return s;
    }

    public static String toneInstruction(String tone, String dst) {
        String safe = normalizeTone(tone);
        String lang = LanguageDetector.normalize(dst);
        if ("ja".equals(lang)) {
            if ("keigo".equals(safe)) {
                return " Mức độ kính ngữ tiếng Nhật: KÍNH NGỮ CÔNG SỞ (敬語 — 尊敬語・謙譲語・丁寧語). "
                        + "Bắt buộc dùng cách nói kinh doanh trang trọng với khách hàng/sếp Nhật (ví dụ: お越しいただく, ご確認いただけますでしょうか, 承知いたしました, 申し上げます).";
            }
            if ("casual".equals(safe)) {
                return " Mức độ tiếng Nhật: THÂN MẬT (タメ口 / 普通形) dùng với bạn bè hoặc đồng nghiệp thân thiết (ví dụ: 行くよ, ありがとう, わかった).";
            }
            return " Mức độ tiếng Nhật: LỊCH SỰ CHUẨN (丁寧語 — です・ます調), tự nhiên trong giao tiếp hàng ngày và công việc.";
        }
        if ("vi".equals(lang)) {
            if ("keigo".equals(safe)) {
                return " Sắc thái tiếng Việt: TRANG TRỌNG / CÔNG SỞ (dùng 'Quý công ty', 'anh/chị', 'xin vui lòng', 'trân trọng').";
            }
            if ("casual".equals(safe)) {
                return " Sắc thái tiếng Việt: THÂN MẬT, gần gũi (dùng 'mình/bạn', tự nhiên như nói chuyện đời thường).";
            }
            return " Sắc thái tiếng Việt: LỊCH SỰ, tự nhiên, chuyên nghiệp.";
        }
        if ("ko".equals(lang)) {
            if ("keigo".equals(safe)) {
                return " Korean register: Formal honorific business style (합쇼체/극존칭, e.g., ~하십시오, ~드리겠습니다).";
            }
            if ("casual".equals(safe)) {
                return " Korean register: Friendly casual conversational style (반말) suitable for close friends/peers.";
            }
            return " Korean register: Standard polite workplace style (해요체).";
        }
        if ("zh".equals(lang)) {
            if ("keigo".equals(safe)) {
                return " Chinese register: Formal business honorific tone (商务敬语, e.g., 您, 敬请, 诚挚感谢).";
            }
            if ("casual".equals(safe)) {
                return " Chinese register: Relaxed, friendly everyday tone (日常口语).";
            }
            return " Chinese register: Standard polite workplace tone (礼貌得体的职场用语).";
        }
        if ("keigo".equals(safe)) return " English register: Formal, respectful executive/client business tone.";
        if ("casual".equals(safe)) return " English register: Relaxed, friendly conversational tone.";
        return " English register: Polite, natural workplace tone.";
    }

    private static String sanitizeSpeaker(String raw) {
        if (raw == null || raw.isBlank()) return "Speaker";
        int nl = raw.indexOf('\n');
        int cr = raw.indexOf('\r');
        int cut = raw.length();
        if (nl >= 0) cut = Math.min(cut, nl);
        if (cr >= 0) cut = Math.min(cut, cr);
        String clean = raw.substring(0, cut).replaceAll("[\\p{Cntrl}]", "").trim();
        if (clean.length() > 40) clean = clean.substring(0, 40);
        return clean.isEmpty() ? "Speaker" : clean;
    }

    private static String sanitizeLine(String raw, int maxLen) {
        if (raw == null) return "";
        String clean = raw.replaceAll("[\\r\\n]+", " ").trim();
        return clean.length() > maxLen ? clean.substring(0, maxLen) : clean;
    }

    public static String buildSystemPrompt(String src, String dst, String tone, TranslationOptions options) {
        TranslationOptions opts = options == null ? TranslationOptions.EMPTY : options;
        String toneRule = toneInstruction(tone, dst);
        String basePrompt;
        if ("ja".equals(src) && "vi".equals(dst)) {
            basePrompt = "Bạn là một chuyên gia biên dịch song ngữ Nhật - Việt chuyên nghiệp với nhiều năm kinh nghiệm trong lĩnh vực Công nghệ thông tin (IT), kinh doanh và giao tiếp công sở. Hãy dịch chính xác, tự nhiên từ tiếng Nhật sang tiếng Việt theo các quy tắc:\n"
                    + "1. Văn phong tự nhiên, thuần Việt: Tránh dịch cứng từng chữ, không dịch máy móc mẫu câu nhờ vả lịch sự như '〜ていただけますと幸いです' thành 'nếu được thì tốt/hạnh phúc' mà dùng 'rất mong...', 'xin vui lòng...'; sắp xếp trật tự thời gian/địa điểm thuận tai tiếng Việt; dịch chính xác mọi từ Kanji (ví dụ 出張 = đi công tác).\n"
                    + "2. Kính ngữ & sắc thái: Chuyển đổi kính ngữ, khiêm nhường ngữ sang sắc thái lịch sự chuyên nghiệp, chọn đại từ hợp ngữ cảnh (tôi, chúng tôi, anh/chị, quý đối tác/khách hàng); dịch đúng sắc thái mở đầu email Nhật (ví dụ 'いつも大変お世話になっております' -> 'Xin chân thành cảm ơn Quý công ty đã luôn tin tưởng và hợp tác', không dịch cộc lốc là 'Xin chào')." + toneRule + "\n"
                    + "3. Thuật ngữ IT, kinh doanh & tên riêng: Dịch đúng (遅延問題 = vấn đề độ trễ/chậm, 進捗報告 = báo cáo tiến độ); giữ nguyên Database, Server, API, Deploy, Bug; phiên âm Romaji tên người Nhật (佐藤 -> Sato) và giữ nguyên tên công ty/thương hiệu tiếng Anh (テックソリューション -> Tech Solution), không tự ý dịch nghĩa tên riêng; giữ nguyên mã __GLOSS_n__ nếu có.\n"
                    + "4. Chỉ trả về duy nhất nội dung bản dịch hoàn chỉnh, không thêm lời chào, giải thích hay dấu ngoặc kép thừa.";
        } else {
            String srcLabel = LanguageDetector.displayName(src);
            String dstLabel = LanguageDetector.displayName(dst);
            basePrompt = "You are a professional multilingual translator specializing in IT, business, and workplace communication. "
                    + "Translate accurately and naturally from " + srcLabel + " to " + dstLabel + "." + toneRule + " "
                    + "Preserve meaning, tense, politeness/honorifics, proper nouns/brands, IT terms (API, Server, Database, Deploy, Bug), line breaks, and any __GLOSS_n__ tokens. "
                    + "Return ONLY the translated text with no greetings, notes, or extra quotes.";
        }
        StringBuilder sb = new StringBuilder(basePrompt);
        if (!opts.context().isEmpty()) {
            sb.append("\n5. Context disambiguation: Use [Recent conversation context] ONLY to resolve omitted subjects, pronouns, and true speaker intent. Translate ONLY the sentence under [Translate ONLY the sentence below].");
        }
        if (opts.spokenMode()) {
            sb.append("\n6. Live spoken ASR & intent repair: Input comes from speech recognition and may contain homophone mishearings, phonetic IT loanwords, or missing punctuation. Silently repair obvious ASR mistakes using context and translate the speaker's true communicative intent (including Japanese indirect politeness/refusals) cleanly with no meta-commentary.");
        }
        if (!opts.memoryExamples().isEmpty()) {
            sb.append("\n7. Learned translation memory: Follow the exact phrasing, terminology, and intent shown in [Learned user translation examples].");
        }
        return sb.toString();
    }

    private static String normalizeCompareKey(String s) {
        if (s == null) return "";
        return s.toLowerCase().replaceAll("\\s+", " ").trim();
    }

    private static java.util.Set<String> buildSimilarityTokens(String text) {
        String clean = normalizeCompareKey(text).replaceAll("[.,!?;:()「」\"'`]", "");
        java.util.Set<String> set = new java.util.HashSet<>();
        if (clean.isEmpty()) return set;
        for (String w : clean.split("\\s+")) {
            if (w.length() >= 2) set.add("w:" + w);
        }
        String compact = clean.replaceAll("\\s+", "");
        for (int i = 0; i < compact.length() - 1; i++) {
            set.add("b:" + compact.substring(i, i + 2));
        }
        if (set.isEmpty() && !compact.isEmpty()) set.add("c:" + compact);
        return set;
    }

    public static MemoryRetrieval retrieveMemoryExamples(
            String text,
            String sourceLang,
            String targetLang,
            String tone,
            List<MemoryExample> memoryList,
            int limit) {
        if (memoryList == null || memoryList.isEmpty()) {
            return new MemoryRetrieval(null, List.of());
        }
        String src = LanguageDetector.normalize(sourceLang);
        String dst = LanguageDetector.normalize(targetLang);
        String safeTone = normalizeTone(tone);
        String queryKey = normalizeCompareKey(text);
        if (queryKey.isEmpty()) return new MemoryRetrieval(null, List.of());

        List<MemoryExample> candidates = new java.util.ArrayList<>();
        MemoryExample exactSameTone = null;
        MemoryExample exactAnyTone = null;

        for (MemoryExample raw : memoryList) {
            if (raw == null) continue;
            String itemSrc = LanguageDetector.normalize(raw.sourceLang());
            String itemDst = LanguageDetector.normalize(raw.targetLang());
            if (!itemSrc.equals(src) || !itemDst.equals(dst)) continue;
            String srcText = sanitizeLine(raw.sourceText(), 500);
            String dstText = sanitizeLine(raw.correctedText(), 800);
            if (srcText.isEmpty() || dstText.isEmpty()) continue;
            String itemTone = normalizeTone(raw.tone());
            MemoryExample item = new MemoryExample(itemSrc, itemDst, itemTone, srcText, dstText, sanitizeLine(raw.contextNote(), 200));
            if (normalizeCompareKey(srcText).equals(queryKey)) {
                if (itemTone.equals(safeTone)) exactSameTone = item;
                else if (exactAnyTone == null) exactAnyTone = item;
            }
            candidates.add(item);
        }
        MemoryExample exact = exactSameTone != null ? exactSameTone : exactAnyTone;
        if (exact != null) {
            return new MemoryRetrieval(exact, List.of(exact));
        }
        java.util.Set<String> qTokens = buildSimilarityTokens(text);
        record Scored(MemoryExample item, double score) {}
        List<Scored> scored = new java.util.ArrayList<>();
        for (MemoryExample item : candidates) {
            java.util.Set<String> cTokens = buildSimilarityTokens(item.sourceText());
            int inter = 0;
            for (String tk : qTokens) {
                if (cTokens.contains(tk)) inter++;
            }
            int union = qTokens.size() + cTokens.size() - inter;
            double jaccard = union > 0 ? ((double) inter / union) : 0.0;
            if (jaccard >= 0.14) {
                scored.add(new Scored(item, jaccard + (item.tone().equals(safeTone) ? 0.08 : 0.0)));
            }
        }
        scored.sort((a, b) -> Double.compare(b.score(), a.score()));
        int cap = Math.max(1, limit);
        List<MemoryExample> top = scored.stream().limit(cap).map(Scored::item).toList();
        return new MemoryRetrieval(null, top);
    }

    public static String exportMemoryToFineTuneJsonl(List<MemoryExample> entries) {
        if (entries == null || entries.isEmpty()) return "";
        com.fasterxml.jackson.databind.ObjectMapper om = new com.fasterxml.jackson.databind.ObjectMapper();
        StringBuilder sb = new StringBuilder();
        for (MemoryExample raw : entries) {
            if (raw == null) continue;
            String src = LanguageDetector.normalize(raw.sourceLang());
            String dst = LanguageDetector.normalize(raw.targetLang());
            String tone = normalizeTone(raw.tone());
            String srcText = raw.sourceText() == null ? "" : raw.sourceText().trim();
            String dstText = raw.correctedText() == null ? "" : raw.correctedText().trim();
            String note = raw.contextNote() == null ? "" : raw.contextNote().trim();
            if (srcText.isEmpty() || dstText.isEmpty()) continue;
            String sys = "You are a professional " + LanguageDetector.displayName(src) + " to "
                    + LanguageDetector.displayName(dst) + " translator. Preserve the speaker's true communicative intent, tone ("
                    + tone + "), and domain terminology." + (note.isEmpty() ? "" : (" Context: " + note + "."))
                    + " Return ONLY the translation.";
            try {
                sb.append(om.writeValueAsString(Map.of(
                        "messages", List.of(
                                Map.of("role", "system", "content", sys),
                                Map.of("role", "user", "content", srcText),
                                Map.of("role", "assistant", "content", dstText)
                        )
                ))).append('\n');
            } catch (Exception ignored) {}
        }
        return sb.toString();
    }

    public static String buildUserMessage(String text, TranslationOptions options) {
        String trimmed = text == null ? "" : text.trim();
        TranslationOptions opts = options == null ? TranslationOptions.EMPTY : options;
        if (opts.context().isEmpty() && opts.memoryExamples().isEmpty()) {
            return trimmed;
        }
        List<String> sections = new java.util.ArrayList<>();
        if (!opts.memoryExamples().isEmpty()) {
            StringBuilder mem = new StringBuilder();
            for (MemoryExample ex : opts.memoryExamples()) {
                if (ex == null) continue;
                String s = sanitizeLine(ex.sourceText(), 500);
                String c = sanitizeLine(ex.correctedText(), 800);
                if (s.isEmpty() || c.isEmpty()) continue;
                String note = sanitizeLine(ex.contextNote(), 200);
                mem.append("- \"").append(s).append("\" => \"").append(c).append("\"");
                if (!note.isEmpty()) mem.append(" (").append(note).append(")");
                mem.append("\n");
            }
            if (!mem.isEmpty()) {
                sections.add("[Learned user translation examples — follow this exact style and meaning]\n" + mem.toString().trim());
            }
        }
        if (!opts.context().isEmpty()) {
            List<ContextTurn> turns = opts.context();
            int from = Math.max(0, turns.size() - 6);
            StringBuilder ctx = new StringBuilder();
            for (int i = from; i < turns.size(); i++) {
                ContextTurn t = turns.get(i);
                if (t == null) continue;
                String orig = sanitizeLine(t.originalText(), 220);
                if (orig.isEmpty()) continue;
                String trans = sanitizeLine(t.translatedText(), 220);
                ctx.append("- ").append(sanitizeSpeaker(t.speaker())).append(": ").append(orig);
                if (!trans.isEmpty()) {
                    ctx.append(" => ").append(trans);
                }
                ctx.append("\n");
            }
            if (!ctx.isEmpty()) {
                sections.add("[Recent conversation context — read-only, DO NOT translate or repeat]\n" + ctx.toString().trim());
            }
        }
        if (sections.isEmpty()) return trimmed;
        sections.add("[Translate ONLY the sentence below]\n" + trimmed);
        return String.join("\n\n", sections);
    }

    private String translateWithOpenAi(String text, String src, String dst, String tone, TranslationOptions options) {
        String url = properties.getOpenai().getBaseUrl() + "/chat/completions";
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        headers.setBearerAuth(properties.getOpenai().getApiKey());

        String systemPrompt = buildSystemPrompt(src, dst, tone, options);
        String userMessage = buildUserMessage(text, options);

        Map<String, Object> payload = Map.of(
                "model", properties.getOpenai().getTranslateModel(),
                "temperature", 0.1,
                "messages", List.of(
                        Map.of("role", "system", "content", systemPrompt),
                        Map.of("role", "user", "content", userMessage)
                )
        );

        ResponseEntity<JsonNode> res = restTemplate.postForEntity(
                url, new HttpEntity<>(payload, headers), JsonNode.class);
        JsonNode body = res.getBody();
        if (body == null) return "";
        return body.path("choices").path(0).path("message").path("content").asText("").trim();
    }

    private String translateWithGoogleGtx(String text, String src, String dst) {
        String encoded = URLEncoder.encode(text.trim(), StandardCharsets.UTF_8);
        URI uri = URI.create("https://translate.googleapis.com/translate_a/single?client=gtx&sl="
                + src + "&tl=" + dst + "&dt=t&q=" + encoded);
        JsonNode json = restTemplate.getForObject(uri, JsonNode.class);
        if (json == null || !json.isArray() || json.isEmpty() || !json.get(0).isArray()) return "";
        StringBuilder sb = new StringBuilder();
        for (JsonNode seg : json.get(0)) {
            if (seg.isArray() && !seg.isEmpty() && seg.get(0).isTextual()) {
                sb.append(seg.get(0).asText());
            }
        }
        return sb.toString().trim();
    }

    private String translateWithMyMemory(String text, String src, String dst) {
        String encoded = URLEncoder.encode(text.trim(), StandardCharsets.UTF_8);
        String pair = URLEncoder.encode(src + "|" + dst, StandardCharsets.UTF_8);
        URI uri = URI.create("https://api.mymemory.translated.net/get?q=" + encoded + "&langpair=" + pair);
        JsonNode json = restTemplate.getForObject(uri, JsonNode.class);
        if (json == null) return "";
        return json.path("responseData").path("translatedText").asText("").trim();
    }
}
