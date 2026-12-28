package vn.jpvn.translate.chat;

import com.fasterxml.jackson.databind.JsonNode;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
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
import vn.jpvn.translate.room.RoomService;
import vn.jpvn.translate.speech.LanguageDetector;
import vn.jpvn.translate.transcript.TranscriptService;
import vn.jpvn.translate.translation.TranslationService;

/**
 * Chatbot hỏi đáp và giải thích song ngữ theo ngữ cảnh hội thoại (F08).
 * Tiêu chí nghiệm thu:
 * - Giữ ngữ cảnh hội thoại gần nhất
 * - Trả lời song ngữ (Tiếng Việt + 日本語)
 * - Có giới hạn số lượt sử dụng mỗi phòng (MAX_TURNS_PER_ROOM)
 * - Có bộ lọc nội dung không phù hợp
 */
@Service
public class ChatbotService {

    private static final Logger log = LoggerFactory.getLogger(ChatbotService.class);
    public static final int MAX_TURNS_PER_ROOM = 20;

    private static final Pattern BLOCKED_CONTENT = Pattern.compile(
            "(?i)(hack|ddos|malware|ransomware|exploit|\\bbomb?\\b|vũ khí|tự tử|ma túy|porn|xxx|\\bsex\\b|fuck|địt|đụ|lồn|cặc|死ね|殺す)");

    public record ChatResponse(
            boolean allowed,
            String answerVi,
            String answerJa,
            int usedTurns,
            int remainingTurns,
            String provider,
            String notice) {}

    private final JpVnProperties properties;
    private final TranscriptService transcriptService;
    private final TranslationService translationService;
    private final RestTemplate restTemplate;
    private final Map<String, AtomicInteger> turnsByRoom = new ConcurrentHashMap<>();

    public ChatbotService(
            JpVnProperties properties,
            TranscriptService transcriptService,
            TranslationService translationService) {
        this.properties = properties;
        this.transcriptService = transcriptService;
        this.translationService = translationService;
        SimpleClientHttpRequestFactory rf = new SimpleClientHttpRequestFactory();
        rf.setConnectTimeout(4000);
        rf.setReadTimeout(15000);
        this.restTemplate = new RestTemplate(rf);
    }

    public ChatResponse ask(String roomCode, String question, String focusSentence) {
        String code = RoomService.normalize(roomCode);
        String q = question == null ? "" : question.trim();
        AtomicInteger counter = turnsByRoom.computeIfAbsent(code, k -> new AtomicInteger(0));

        if (q.isBlank()) {
            int used = counter.get();
            return new ChatResponse(false, "Vui lòng nhập câu hỏi cần giải thích.", "質問を入力してください。",
                    used, Math.max(0, MAX_TURNS_PER_ROOM - used), "validation", "Câu hỏi trống");
        }

        // Bộ lọc nội dung không phù hợp
        if (isBlocked(q) || (focusSentence != null && isBlocked(focusSentence))) {
            int used = counter.get();
            return new ChatResponse(false,
                    "Nội dung này không nằm trong phạm vi hỗ trợ học ngôn ngữ của trợ lý.",
                    "この内容は言語学習サポートの対象外のため回答できません。",
                    used, Math.max(0, MAX_TURNS_PER_ROOM - used), "content-filter", "Đã chặn bởi bộ lọc nội dung");
        }

        // Giới hạn số lượt hỏi mỗi phòng (kiểm tra nguyên tử tránh race condition)
        int used = counter.incrementAndGet();
        if (used > MAX_TURNS_PER_ROOM) {
            counter.decrementAndGet();
            return new ChatResponse(false,
                    "Phòng này đã dùng hết " + MAX_TURNS_PER_ROOM + " lượt hỏi đáp trợ lý.",
                    "このルームのチャットボット利用回数上限（" + MAX_TURNS_PER_ROOM + "回）に達しました。",
                    MAX_TURNS_PER_ROOM, 0, "rate-limit", "Đã đạt giới hạn lượt sử dụng");
        }
        int remaining = Math.max(0, MAX_TURNS_PER_ROOM - used);

        List<TranscriptService.Entry> recent = transcriptService.getRecentEntries(code, 8);

        if (properties.hasOpenAiKey()) {
            try {
                ChatResponse ai = askOpenAi(q, focusSentence, recent, used, remaining);
                if (ai != null) return ai;
            } catch (Exception e) {
                log.warn("Chatbot OpenAI failed, using local bilingual helper: {}", e.getMessage());
            }
        }

        return buildLocalBilingualAnswer(q, focusSentence, recent, used, remaining);
    }

    public boolean isBlocked(String text) {
        return text != null && BLOCKED_CONTENT.matcher(text).find();
    }

    public int getRemainingTurns(String roomCode) {
        AtomicInteger counter = turnsByRoom.get(RoomService.normalize(roomCode));
        int used = counter == null ? 0 : counter.get();
        return Math.max(0, MAX_TURNS_PER_ROOM - used);
    }

    public void clear(String roomCode) {
        if (roomCode != null) {
            turnsByRoom.remove(RoomService.normalize(roomCode));
        }
    }

    private ChatResponse askOpenAi(
            String question,
            String focusSentence,
            List<TranscriptService.Entry> recent,
            int used,
            int remaining) {
        StringBuilder context = new StringBuilder();
        for (TranscriptService.Entry e : recent) {
            context.append("- ").append(e.speaker()).append(": ")
                    .append(e.originalText()).append(" => ").append(e.translatedText()).append("\n");
        }

        String systemPrompt = "You are a bilingual Japanese-Vietnamese language tutor assisting a live conversation. "
                + "Explain vocabulary, grammar, nuance, or polite forms (keigo) concisely. "
                + "ALWAYS respond in strict JSON with two keys: \"vi\" (Vietnamese explanation) and \"ja\" (Japanese explanation).";

        String userPrompt = "Recent conversation context:\n"
                + (context.isEmpty() ? "(none yet)\n" : context.toString())
                + (focusSentence != null && !focusSentence.isBlank() ? "\nFocused sentence: " + focusSentence + "\n" : "")
                + "\nUser question: " + question;

        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        headers.setBearerAuth(properties.getOpenai().getApiKey());

        Map<String, Object> body = Map.of(
                "model", properties.getOpenai().getTranslateModel(),
                "temperature", 0.3,
                "response_format", Map.of("type", "json_object"),
                "messages", List.of(
                        Map.of("role", "system", "content", systemPrompt),
                        Map.of("role", "user", "content", userPrompt)
                )
        );

        ResponseEntity<JsonNode> res = restTemplate.postForEntity(
                properties.getOpenai().getBaseUrl() + "/chat/completions",
                new HttpEntity<>(body, headers),
                JsonNode.class);

        JsonNode json = res.getBody();
        if (json == null) return null;
        String content = json.path("choices").path(0).path("message").path("content").asText("");
        if (content.isBlank()) return null;

        try {
            com.fasterxml.jackson.databind.ObjectMapper mapper = new com.fasterxml.jackson.databind.ObjectMapper();
            JsonNode parsed = mapper.readTree(content);
            String vi = parsed.path("vi").asText("").trim();
            String ja = parsed.path("ja").asText("").trim();
            if (!vi.isBlank() && !ja.isBlank()) {
                return new ChatResponse(true, vi, ja, used, remaining, "openai", "");
            }
        } catch (Exception ignored) {}
        return null;
    }

    private ChatResponse buildLocalBilingualAnswer(
            String question,
            String focusSentence,
            List<TranscriptService.Entry> recent,
            int used,
            int remaining) {
        String targetText = (focusSentence != null && !focusSentence.isBlank())
                ? focusSentence.trim()
                : (!recent.isEmpty() ? recent.get(recent.size() - 1).originalText() : question);

        String lang = LanguageDetector.detect(targetText, "vi");
        String opp = LanguageDetector.opposite(lang);
        TranslationService.TranslationResult tr = translationService.translate(targetText, lang, opp);

        StringBuilder vi = new StringBuilder();
        StringBuilder ja = new StringBuilder();

        vi.append("Câu đang xét: \"").append(targetText).append("\"\n");
        vi.append("• Nghĩa tương đương: ").append(tr.translatedText()).append("\n");
        if (question.toLowerCase().contains("lịch sự") || question.toLowerCase().contains("keigo") || question.contains("敬語")) {
            vi.append("• Gợi ý nói lịch sự (Keigo): thêm 「〜いただけますでしょうか」 hoặc 「よろしくお願いいたします」 ở cuối câu khi trao đổi với đối tác Nhật.");
            ja.append("対象文：「").append(targetText).append("」\n");
            ja.append("• 対訳：").append(tr.translatedText()).append("\n");
            ja.append("• 丁寧な表現：ビジネス場面では文末に「〜いただけますでしょうか」「よろしくお願いいたします」を添えると自然です。");
        } else {
            vi.append("• Ngữ cảnh hội thoại gần nhất: đang có ").append(recent.size())
              .append(" câu đã chốt. Bạn có thể hỏi cụ thể về cách nói lịch sự (keigo) hoặc bấm chọn từng câu phụ đề để tra nhanh.");
            ja.append("対象文：「").append(targetText).append("」\n");
            ja.append("• 対訳：").append(tr.translatedText()).append("\n");
            ja.append("• 会話履歴：現在 ").append(recent.size())
              .append(" 件の確定字幕を保持しています。敬語や言い換えについても質問できます。");
        }

        return new ChatResponse(true, vi.toString(), ja.toString(), used, remaining, "bilingual-helper", "");
    }
}
