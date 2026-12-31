package vn.jpvn.translate.web;

import jakarta.servlet.http.HttpServletRequest;
import java.util.Map;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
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

/** Quản lý thư viện Glossary cá nhân của người dùng đăng nhập (/api/me/glossaries), đồng bộ hợp đồng với Cloudflare Worker. */
@RestController
@RequestMapping("/api/me/glossaries")
public class UserGlossaryController {

    public record GlossaryPayload(String id, String name, String content) {}

    private final UserAccountService accounts;
    private final RateLimitService rateLimit;

    public UserGlossaryController(UserAccountService accounts) {
        this(accounts, new RateLimitService());
    }

    @Autowired
    public UserGlossaryController(UserAccountService accounts, RateLimitService rateLimit) {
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
        var res = accounts.listGlossaries(token);
        if (!res.ok()) {
            return ResponseEntity.status(res.status()).body(Map.of("error", res.error()));
        }
        return ResponseEntity.ok(Map.of("glossaries", res.glossaries()));
    }

    @PostMapping
    public ResponseEntity<?> save(@RequestBody(required = false) GlossaryPayload payload, HttpServletRequest req) {
        ResponseEntity<?> limited = rateLimitedIfNeeded(req);
        if (limited != null) return limited;
        String token = AuthController.readSessionCookie(req);
        String id = payload != null ? payload.id() : null;
        String name = payload != null ? payload.name() : null;
        String content = payload != null ? payload.content() : null;
        var res = accounts.saveGlossary(token, id, name, content);
        if (!res.ok()) {
            return ResponseEntity.status(res.status()).body(Map.of("error", res.error()));
        }
        return ResponseEntity.ok(Map.of(
                "glossary", res.glossary(),
                "glossaries", res.glossaries()));
    }

    @DeleteMapping
    public ResponseEntity<?> delete(
            @RequestParam(required = false) String id,
            @RequestBody(required = false) GlossaryPayload payload,
            HttpServletRequest req) {
        ResponseEntity<?> limited = rateLimitedIfNeeded(req);
        if (limited != null) return limited;
        String token = AuthController.readSessionCookie(req);
        String resolvedId = (id != null && !id.isBlank()) ? id : (payload != null ? payload.id() : "");
        var res = accounts.deleteGlossary(token, resolvedId);
        if (!res.ok()) {
            return ResponseEntity.status(res.status()).body(Map.of("error", res.error()));
        }
        return ResponseEntity.ok(Map.of(
                "ok", true,
                "glossaries", res.glossaries()));
    }
}
