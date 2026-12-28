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

    public TranslationResult translate(String text, String sourceLang, String targetLang) {
        return translate(text, sourceLang, targetLang, "polite");
    }

    public TranslationResult translateWithGlossary(
            String text,
            String sourceLang,
            String targetLang,
            String tone,
            Map<String, String> glossary) {
        if (glossary == null || glossary.isEmpty()) {
            return translate(text, sourceLang, targetLang, tone);
        }
        GlossaryProcessor.MaskedText masked = GlossaryProcessor.applyPlaceholders(text, glossary);
        TranslationResult res = translate(masked.maskedText(), sourceLang, targetLang, tone);
        String restored = GlossaryProcessor.restorePlaceholders(res.translatedText(), masked.placeholders());
        return new TranslationResult(restored, res.sourceLang(), res.targetLang(), res.tone(), res.provider(), res.latencyMs());
    }

    public TranslationResult translate(String text, String sourceLang, String targetLang, String tone) {
        long start = System.currentTimeMillis();
        String src = LanguageDetector.normalize(sourceLang);
        String dst = (targetLang == null || targetLang.isBlank())
                ? LanguageDetector.opposite(src)
                : LanguageDetector.normalize(targetLang);
        String safeTone = normalizeTone(tone);

        if (text == null || text.isBlank()) {
            return new TranslationResult("", src, dst, safeTone, "empty", 0);
        }
        String trimmed = text.trim();
        if (src.equals(dst)) {
            return new TranslationResult(trimmed, src, dst, safeTone, "same-lang", 0);
        }

        if (properties.hasOpenAiKey() && !openAiAuthFailed && System.currentTimeMillis() >= openAiRateLimitedUntilMs) {
            try {
                String out = cleanTranslationOutput(translateWithOpenAi(trimmed, src, dst, safeTone));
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

    private String translateWithOpenAi(String text, String src, String dst, String tone) {
        String url = properties.getOpenai().getBaseUrl() + "/chat/completions";
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        headers.setBearerAuth(properties.getOpenai().getApiKey());

        String toneRule = toneInstruction(tone, dst);
        String systemPrompt;
        if ("ja".equals(src) && "vi".equals(dst)) {
            systemPrompt = "Bạn là một chuyên gia biên dịch song ngữ Nhật - Việt chuyên nghiệp với nhiều năm kinh nghiệm trong lĩnh vực Công nghệ thông tin (IT), kinh doanh và giao tiếp công sở. Hãy dịch chính xác, tự nhiên từ tiếng Nhật sang tiếng Việt theo các quy tắc:\n"
                    + "1. Văn phong tự nhiên, thuần Việt: Tránh dịch cứng từng chữ, không dịch máy móc mẫu câu nhờ vả lịch sự như '〜ていただけますと幸いです' thành 'nếu được thì tốt/hạnh phúc' mà dùng 'rất mong...', 'xin vui lòng...'; sắp xếp trật tự thời gian/địa điểm thuận tai tiếng Việt; dịch chính xác mọi từ Kanji (ví dụ 出張 = đi công tác).\n"
                    + "2. Kính ngữ & sắc thái: Chuyển đổi kính ngữ, khiêm nhường ngữ sang sắc thái lịch sự chuyên nghiệp, chọn đại từ hợp ngữ cảnh (tôi, chúng tôi, anh/chị, quý đối tác/khách hàng); dịch đúng sắc thái mở đầu email Nhật (ví dụ 'いつも大変お世話になっております' -> 'Xin chân thành cảm ơn Quý công ty đã luôn tin tưởng và hợp tác', không dịch cộc lốc là 'Xin chào')." + toneRule + "\n"
                    + "3. Thuật ngữ IT, kinh doanh & tên riêng: Dịch đúng (遅延問題 = vấn đề độ trễ/chậm, 進捗報告 = báo cáo tiến độ); giữ nguyên Database, Server, API, Deploy, Bug; phiên âm Romaji tên người Nhật (佐藤 -> Sato) và giữ nguyên tên công ty/thương hiệu tiếng Anh (テックソリューション -> Tech Solution), không tự ý dịch nghĩa tên riêng; giữ nguyên mã __GLOSS_n__ nếu có.\n"
                    + "4. Chỉ trả về duy nhất nội dung bản dịch hoàn chỉnh, không thêm lời chào, giải thích hay dấu ngoặc kép thừa.";
        } else {
            String srcLabel = LanguageDetector.displayName(src);
            String dstLabel = LanguageDetector.displayName(dst);
            systemPrompt = "You are a professional multilingual translator specializing in IT, business, and workplace communication. "
                    + "Translate accurately and naturally from " + srcLabel + " to " + dstLabel + "." + toneRule + " "
                    + "Preserve meaning, tense, politeness/honorifics, proper nouns/brands, IT terms (API, Server, Database, Deploy, Bug), line breaks, and any __GLOSS_n__ tokens. "
                    + "Return ONLY the translated text with no greetings, notes, or extra quotes.";
        }

        Map<String, Object> payload = Map.of(
                "model", properties.getOpenai().getTranslateModel(),
                "temperature", 0.1,
                "messages", List.of(
                        Map.of("role", "system", "content", systemPrompt),
                        Map.of("role", "user", "content", text)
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
