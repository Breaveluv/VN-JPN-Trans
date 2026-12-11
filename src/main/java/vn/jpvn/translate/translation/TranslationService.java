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

        String systemPrompt = "vi".equals(dst)
                ? "Bạn là biên dịch viên Nhật-Việt chuyên nghiệp. Hãy dịch sang tiếng Việt thật tự nhiên, mềm mại, trôi chảy theo ngữ cảnh như người Việt viết thực tế; tránh dịch cứng từng từ. Giữ nguyên các mã __GLOSS_n__ nếu có. Chỉ trả về bản dịch."
                : "You are a professional Vietnamese-Japanese translator. Translate into natural, idiomatic Japanese (polite Desu/Masu style). Avoid stiff word-for-word translation. Preserve any __GLOSS_n__ tokens. Return ONLY the translated text.";

        Map<String, Object> payload = Map.of(
                "model", properties.getOpenai().getTranslateModel(),
                "temperature", 0.35,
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
