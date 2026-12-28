package vn.jpvn.translate.web;

import jakarta.servlet.http.HttpServletRequest;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.ResponseBody;
import vn.jpvn.translate.chat.AiConversationService;
import vn.jpvn.translate.config.RateLimitService;

@Controller
public class AiConversationController {

    public record ConverseRequest(
            String message,
            String scenario,
            String userName,
            List<AiConversationService.HistoryItem> history,
            String targetLang,
            String tone) {}

    private final AiConversationService aiService;
    private final RateLimitService rateLimit;

    public AiConversationController(AiConversationService aiService, RateLimitService rateLimit) {
        this.aiService = aiService;
        this.rateLimit = rateLimit;
    }

    @GetMapping("/ai-chat")
    public String aiChatPage() {
        return "ai-chat";
    }

    @PostMapping("/api/ai/converse")
    @ResponseBody
    public ResponseEntity<?> converse(@RequestBody ConverseRequest req, HttpServletRequest httpReq) {
        if (!rateLimit.allow(httpReq.getRemoteAddr(), "ai-converse", 20)) {
            return ResponseEntity.status(HttpStatus.TOO_MANY_REQUESTS)
                    .body(Map.of("error", "Bạn gửi tin nhắn quá nhanh, vui lòng thử lại sau ít giây."));
        }
        if (req == null || req.message() == null || req.message().isBlank()) {
            return ResponseEntity.badRequest().body(Map.of("error", "Vui lòng nói hoặc nhập nội dung."));
        }
        if (req.message().length() > 1000) {
            return ResponseEntity.badRequest().body(Map.of("error", "Tin nhắn quá dài (tối đa 1.000 ký tự)."));
        }
        return ResponseEntity.ok(aiService.converse(
                req.message(), req.scenario(), req.userName(), req.history(), req.targetLang(), req.tone()));
    }
}
