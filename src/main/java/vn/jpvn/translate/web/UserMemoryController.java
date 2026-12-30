package vn.jpvn.translate.web;

import jakarta.servlet.http.HttpServletRequest;
import java.util.List;
import java.util.Map;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import vn.jpvn.translate.auth.UserAccountService;
import vn.jpvn.translate.config.RateLimitService;
import vn.jpvn.translate.translation.TranslationService;

/** Quản lý Bộ nhớ dịch ngữ nghĩa (/api/me/memory) và xuất dataset Fine-Tuning JSONL đồng bộ với Cloudflare Worker. */
@RestController
@RequestMapping("/api/me/memory")
public class UserMemoryController {

    public record MemoryPayload(
            String id,
            String sourceLang,
            String targetLang,
            String tone,
            String sourceText,
            String correctedText,
            String contextNote,
            List<UserAccountService.MemoryInput> items) {}

    private final UserAccountService accounts;
    private final RateLimitService rateLimit;

    public UserMemoryController(UserAccountService accounts) {
        this(accounts, new RateLimitService());
    }

    @Autowired
    public UserMemoryController(UserAccountService accounts, RateLimitService rateLimit) {
        this.accounts = accounts;
        this.rateLimit = rateLimit;
    }

    private ResponseEntity<?> rateLimitedIfNeeded(HttpServletRequest req) {
        if (rateLimit != null && !rateLimit.allow(req.getRemoteAddr(), "me", 30)) {
            return ResponseEntity.status(HttpStatus.TOO_MANY_REQUESTS)
                    .body(Map.of("error", "Bạn thao tác quá nhanh, vui lòng thử lại sau ít giây."));
        }
        return null;
    }

    @GetMapping
    public ResponseEntity<?> list(HttpServletRequest req) {
        ResponseEntity<?> limited = rateLimitedIfNeeded(req);
        if (limited != null) return limited;
        String token = AuthController.readSessionCookie(req);
        var res = accounts.listMemory(token);
        if (!res.ok()) {
            return ResponseEntity.status(res.status()).body(Map.of("error", res.error()));
        }
        return ResponseEntity.ok(Map.of("items", res.items()));
    }

    @PostMapping
    public ResponseEntity<?> save(@RequestBody(required = false) MemoryPayload payload, HttpServletRequest req) {
        ResponseEntity<?> limited = rateLimitedIfNeeded(req);
        if (limited != null) return limited;
        String token = AuthController.readSessionCookie(req);
        if (payload == null) {
            return ResponseEntity.badRequest().body(Map.of("error", "Vui lòng nhập đầy đủ câu gốc và bản dịch đúng ý."));
        }
        UserAccountService.MemoryResult res = (payload.items() != null && !payload.items().isEmpty())
                ? accounts.saveMemoryBatch(token, payload.items())
                : accounts.saveMemory(
                        token,
                        payload.id(),
                        payload.sourceLang(),
                        payload.targetLang(),
                        payload.tone(),
                        payload.sourceText(),
                        payload.correctedText(),
                        payload.contextNote());
        if (!res.ok()) {
            return ResponseEntity.status(res.status()).body(Map.of("error", res.error()));
        }
        return ResponseEntity.ok(Map.of(
                "ok", true,
                "savedCount", res.savedCount(),
                "item", res.item(),
                "items", res.items()));
    }

    @DeleteMapping
    public ResponseEntity<?> delete(
            @RequestParam(required = false) String id,
            @RequestBody(required = false) MemoryPayload payload,
            HttpServletRequest req) {
        ResponseEntity<?> limited = rateLimitedIfNeeded(req);
        if (limited != null) return limited;
        String token = AuthController.readSessionCookie(req);
        String resolvedId = (id != null && !id.isBlank()) ? id : (payload != null ? payload.id() : "");
        var res = accounts.deleteMemory(token, resolvedId);
        if (!res.ok()) {
            return ResponseEntity.status(res.status()).body(Map.of("error", res.error()));
        }
        return ResponseEntity.ok(Map.of("ok", true, "items", res.items()));
    }

    @GetMapping("/export")
    public ResponseEntity<?> exportJsonl(HttpServletRequest req) {
        ResponseEntity<?> limited = rateLimitedIfNeeded(req);
        if (limited != null) return limited;
        String token = AuthController.readSessionCookie(req);
        var res = accounts.listMemory(token);
        if (!res.ok()) {
            return ResponseEntity.status(res.status()).body(Map.of("error", res.error()));
        }
        List<TranslationService.MemoryExample> examples = res.items().stream()
                .map(m -> new TranslationService.MemoryExample(
                        m.sourceLang(), m.targetLang(), m.tone(),
                        m.sourceText(), m.correctedText(), m.contextNote()))
                .toList();
        String jsonl = TranslationService.exportMemoryToFineTuneJsonl(examples);
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"jpvn-training-dataset.jsonl\"")
                .header(HttpHeaders.CACHE_CONTROL, "private, no-store")
                .contentType(MediaType.parseMediaType("application/x-ndjson;charset=UTF-8"))
                .body(jsonl);
    }
}
