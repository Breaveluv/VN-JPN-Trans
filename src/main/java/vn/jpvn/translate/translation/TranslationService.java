package vn.jpvn.translate.translation;

import com.fasterxml.jackson.databind.JsonNode;
import java.net.URI;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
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

    public record TranslationResult(String translatedText, String sourceLang, String targetLang, String provider, long latencyMs) {}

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

    public TranslationService(JpVnProperties properties) {
        this.properties = properties;
        this.restTemplate = new RestTemplate();
    }

    public TranslationResult translate(String text, String sourceLang, String targetLang) {
        long start = System.currentTimeMillis();
        String src = LanguageDetector.normalize(sourceLang);
        String dst = (targetLang == null || targetLang.isBlank())
                ? LanguageDetector.opposite(src)
                : LanguageDetector.normalize(targetLang);

        if (text == null || text.isBlank()) {
            return new TranslationResult("", src, dst, "empty", 0);
        }

        if (properties.hasOpenAiKey() && !openAiAuthFailed) {
            try {
                String out = translateWithOpenAi(text, src, dst);
                if (!out.isBlank()) {
                    long elapsed = System.currentTimeMillis() - start;
                    log.info("OpenAI translate ({}->{}) in {}ms", src, dst, elapsed);
                    return new TranslationResult(out, src, dst, "openai", elapsed);
                }
            } catch (Exception e) {
                String msg = e.getMessage() != null ? e.getMessage() : "";
                if (msg.contains("401") || msg.contains("403") || msg.contains("429")) {
                    openAiAuthFailed = true;
                }
                log.warn("OpenAI translation failed, falling back to MyMemory: {}", msg);
            }
        }

        if (properties.getTranslation().isMymemoryEnabled()) {
            try {
                String gOut = translateWithGoogleGtx(text, src, dst);
                if (!gOut.isBlank()) {
                    long elapsed = System.currentTimeMillis() - start;
                    log.info("Google GTX translate ({}->{}) in {}ms", src, dst, elapsed);
                    return new TranslationResult(gOut, src, dst, "google-gtx", elapsed);
                }
            } catch (Exception e) {
                log.warn("Google GTX translation failed, trying MyMemory: {}", e.getMessage());
            }
            if (text.trim().length() <= 450) {
                try {
                    String out = translateWithMyMemory(text, src, dst);
                    if (!out.isBlank() && !out.contains("MYMEMORY WARNING")) {
                        long elapsed = System.currentTimeMillis() - start;
                        log.info("MyMemory translate ({}->{}) in {}ms", src, dst, elapsed);
                        return new TranslationResult(out, src, dst, "mymemory", elapsed);
                    }
                } catch (Exception e) {
                    log.warn("MyMemory translation failed, using offline fallback: {}", e.getMessage());
                }
            }
        }

        String fallback = OFFLINE_FALLBACK.getOrDefault(
                text.trim().toLowerCase(),
                "[" + dst.toUpperCase() + "] " + text.trim());
        return new TranslationResult(fallback, src, dst, "offline-fallback", System.currentTimeMillis() - start);
    }

    private String translateWithOpenAi(String text, String src, String dst) {
        String url = properties.getOpenai().getBaseUrl() + "/chat/completions";
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        headers.setBearerAuth(properties.getOpenai().getApiKey());

        String systemPrompt;
        if ("ja".equals(src) && "vi".equals(dst)) {
            systemPrompt = "Bạn là một chuyên gia biên dịch song ngữ Nhật - Việt chuyên nghiệp với nhiều năm kinh nghiệm trong lĩnh vực Công nghệ thông tin (IT), kinh doanh và giao tiếp công sở. Hãy dịch chính xác, tự nhiên từ tiếng Nhật sang tiếng Việt theo các quy tắc:\n"
                    + "1. Văn phong tự nhiên, thuần Việt: Tránh dịch cứng từng chữ, không dịch máy móc mẫu câu nhờ vả lịch sự như '〜ていただけますと幸いです' thành 'nếu được thì tốt/hạnh phúc' mà dùng 'rất mong...', 'xin vui lòng...'; sắp xếp trật tự thời gian/địa điểm thuận tai tiếng Việt; dịch chính xác mọi từ Kanji (ví dụ 出張 = đi công tác).\n"
                    + "2. Kính ngữ & sắc thái: Chuyển đổi kính ngữ, khiêm nhường ngữ sang sắc thái lịch sự chuyên nghiệp, chọn đại từ hợp ngữ cảnh (tôi, chúng tôi, anh/chị, quý đối tác/khách hàng); dịch đúng sắc thái mở đầu email Nhật (ví dụ 'いつも大変お世話になっております' -> 'Xin chân thành cảm ơn Quý công ty đã luôn tin tưởng và hợp tác', không dịch cộc lốc là 'Xin chào').\n"
                    + "3. Thuật ngữ IT, kinh doanh & tên riêng: Dịch đúng (遅延問題 = vấn đề độ trễ/chậm, 進捗報告 = báo cáo tiến độ); giữ nguyên Database, Server, API, Deploy, Bug; phiên âm Romaji tên người Nhật (佐藤 -> Sato) và giữ nguyên tên công ty/thương hiệu tiếng Anh (テックソリューション -> Tech Solution), không tự ý dịch nghĩa tên riêng; giữ nguyên mã __GLOSS_n__ nếu có.\n"
                    + "4. Chỉ trả về duy nhất nội dung bản dịch hoàn chỉnh, không thêm lời chào, giải thích hay dấu ngoặc kép thừa.";
        } else {
            String srcLabel = LanguageDetector.displayName(src);
            String dstLabel = LanguageDetector.displayName(dst);
            systemPrompt = "You are a professional multilingual translator specializing in IT, business, and workplace communication. "
                    + "Translate accurately and naturally from " + srcLabel + " to " + dstLabel + ". "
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
