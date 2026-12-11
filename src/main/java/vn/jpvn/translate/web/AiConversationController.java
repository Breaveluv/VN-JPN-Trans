package vn.jpvn.translate.web;

import java.util.List;
import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.ResponseBody;
import vn.jpvn.translate.chat.AiConversationService;

@Controller
public class AiConversationController {

    public record ConverseRequest(
            String message,
            String scenario,
            String userName,
            List<AiConversationService.HistoryItem> history) {}

    private final AiConversationService aiService;

    public AiConversationController(AiConversationService aiService) {
        this.aiService = aiService;
    }

    @GetMapping("/ai-chat")
    public String aiChatPage() {
        return "ai-chat";
    }

    @PostMapping("/api/ai/converse")
    @ResponseBody
    public ResponseEntity<?> converse(@RequestBody ConverseRequest req) {
        if (req == null || req.message() == null || req.message().isBlank()) {
            return ResponseEntity.badRequest().body(Map.of("error", "Vui lòng nói hoặc nhập nội dung."));
        }
        return ResponseEntity.ok(aiService.converse(req.message(), req.scenario(), req.userName(), req.history()));
    }
}
