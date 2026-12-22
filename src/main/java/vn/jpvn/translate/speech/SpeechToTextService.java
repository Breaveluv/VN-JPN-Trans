package vn.jpvn.translate.speech;

import com.fasterxml.jackson.databind.JsonNode;
import java.io.IOException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Service;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.springframework.web.client.RestTemplate;
import vn.jpvn.translate.config.JpVnProperties;

/**
 * Dịch vụ nhận dạng giọng nói (ASR - F02).
 * Khi có OPENAI_API_KEY sẽ gọi Whisper API (tự nhận diện tiếng Việt / tiếng Nhật).
 */
@Service
public class SpeechToTextService {

    private static final Logger log = LoggerFactory.getLogger(SpeechToTextService.class);

    public record TranscriptResult(String text, String detectedLang, String provider, long latencyMs) {}

    private final JpVnProperties properties;
    private final RestTemplate restTemplate;
    private volatile boolean authFailed = false;
    private volatile long rateLimitedUntilMs = 0L;

    public SpeechToTextService(JpVnProperties properties) {
        this.properties = properties;
        SimpleClientHttpRequestFactory rf = new SimpleClientHttpRequestFactory();
        rf.setConnectTimeout(4000);
        rf.setReadTimeout(20000);
        this.restTemplate = new RestTemplate(rf);
    }

    public boolean isCloudAsrConfigured() {
        return properties.hasOpenAiKey() && !authFailed && System.currentTimeMillis() >= rateLimitedUntilMs;
    }

    public TranscriptResult transcribe(byte[] audioBytes, String filename, String langHint) throws IOException {
        long start = System.currentTimeMillis();
        if (audioBytes == null || audioBytes.length < 512) {
            return new TranscriptResult("", LanguageDetector.normalize(langHint), "skipped", 0);
        }

        if (!isCloudAsrConfigured()) {
            long elapsed = System.currentTimeMillis() - start;
            return new TranscriptResult("", LanguageDetector.normalize(langHint), "no-api-key", elapsed);
        }

        String url = properties.getOpenai().getBaseUrl() + "/audio/transcriptions";
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.MULTIPART_FORM_DATA);
        headers.setBearerAuth(properties.getOpenai().getApiKey());

        String safeName = (filename == null || filename.isBlank()) ? "chunk.webm" : filename;
        ByteArrayResource fileResource = new ByteArrayResource(audioBytes) {
            @Override
            public String getFilename() {
                return safeName;
            }
        };

        MultiValueMap<String, Object> body = new LinkedMultiValueMap<>();
        body.add("file", fileResource);
        body.add("model", properties.getOpenai().getSttModel());
        body.add("response_format", "verbose_json");

        try {
            ResponseEntity<JsonNode> response = restTemplate.postForEntity(
                    url, new HttpEntity<>(body, headers), JsonNode.class);
            long elapsed = System.currentTimeMillis() - start;
            JsonNode json = response.getBody();
            if (json == null) {
                return new TranscriptResult("", LanguageDetector.normalize(langHint), "openai-whisper", elapsed);
            }
            String text = json.path("text").asText("").trim();
            String apiLang = json.path("language").asText("");
            String detected = apiLang.isBlank()
                    ? LanguageDetector.detect(text, langHint)
                    : LanguageDetector.normalize(apiLang);
            // Xác minh lại bằng ký tự để tránh trường hợp Whisper đoán nhầm ngôn ngữ
            if (!text.isBlank()) {
                detected = LanguageDetector.detect(text, detected);
            }
            log.info("ASR completed in {}ms (lang={}, bytes={})", elapsed, detected, audioBytes.length);
            return new TranscriptResult(text, detected, "openai-whisper", elapsed);
        } catch (Exception e) {
            long elapsed = System.currentTimeMillis() - start;
            String msg = e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName();
            if (msg.contains("401") || msg.contains("403")) {
                authFailed = true;
                log.warn("Whisper ASR auth failed ({}ms): {} -> disabling cloud ASR", elapsed, msg);
            } else if (msg.contains("429")) {
                rateLimitedUntilMs = System.currentTimeMillis() + 60_000L;
                log.warn("Whisper ASR rate-limited ({}ms): pausing cloud ASR for 60s", elapsed);
            } else {
                log.warn("Whisper ASR failed after {}ms: {}", elapsed, msg);
            }
            throw new IOException("Dịch vụ nhận dạng giọng nói tạm thời không khả dụng.", e);
        }
    }
}
