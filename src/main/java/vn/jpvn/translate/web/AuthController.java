package vn.jpvn.translate.web;

import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.util.HashMap;
import java.util.Map;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseCookie;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import vn.jpvn.translate.auth.UserAccountService;
import vn.jpvn.translate.config.RateLimitService;

@RestController
@RequestMapping("/api/auth")
public class AuthController {

    public static final String SESSION_COOKIE = "jpvn_session";

    public record AuthPayload(String email, String name, String password, String plan) {}

    private final UserAccountService accounts;
    private final RateLimitService rateLimit;

    public AuthController(UserAccountService accounts, RateLimitService rateLimit) {
        this.accounts = accounts;
        this.rateLimit = rateLimit;
    }

    @GetMapping("/me")
    public ResponseEntity<Map<String, Object>> me(HttpServletRequest req) {
        String token = readSessionCookie(req);
        Map<String, Object> body = new HashMap<>();
        body.put("user", accounts.findBySession(token).orElse(null));
        return ResponseEntity.ok(body);
    }

    @PostMapping("/register")
    public ResponseEntity<?> register(@RequestBody AuthPayload payload, HttpServletRequest req, HttpServletResponse res) {
        if (!rateLimit.allow(req.getRemoteAddr(), "auth", 10)) {
            return ResponseEntity.status(HttpStatus.TOO_MANY_REQUESTS).body(Map.of("error", "Bạn thao tác quá nhanh, vui lòng thử lại sau ít phút."));
        }
        var result = accounts.register(payload.email(), payload.name(), payload.password());
        if (!result.ok()) {
            return ResponseEntity.badRequest().body(Map.of("error", result.error()));
        }
        writeSessionCookie(req, res, result.token(), 30 * 24 * 60 * 60);
        return ResponseEntity.ok(Map.of("user", result.user()));
    }

    @PostMapping("/login")
    public ResponseEntity<?> login(@RequestBody AuthPayload payload, HttpServletRequest req, HttpServletResponse res) {
        if (!rateLimit.allow(req.getRemoteAddr(), "auth", 10)) {
            return ResponseEntity.status(HttpStatus.TOO_MANY_REQUESTS).body(Map.of("error", "Bạn thao tác quá nhanh, vui lòng thử lại sau ít phút."));
        }
        var result = accounts.login(payload.email(), payload.password());
        if (!result.ok()) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body(Map.of("error", result.error()));
        }
        writeSessionCookie(req, res, result.token(), 30 * 24 * 60 * 60);
        return ResponseEntity.ok(Map.of("user", result.user()));
    }

    @PostMapping("/logout")
    public ResponseEntity<?> logout(HttpServletRequest req, HttpServletResponse res) {
        accounts.logout(readSessionCookie(req));
        writeSessionCookie(req, res, "", 0);
        return ResponseEntity.ok(Map.of("ok", true));
    }

    @PostMapping("/plan")
    public ResponseEntity<?> updatePlan(@RequestBody AuthPayload payload, HttpServletRequest req) {
        String token = readSessionCookie(req);
        return accounts.updatePlan(token, payload != null ? payload.plan() : "free")
                .<ResponseEntity<?>>map(u -> ResponseEntity.ok(Map.of("user", u)))
                .orElseGet(() -> ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                        .body(Map.of("error", "Vui lòng đăng nhập để nâng cấp gói.")));
    }

    public static String readSessionCookie(HttpServletRequest req) {
        Cookie[] cookies = req.getCookies();
        if (cookies == null) return "";
        for (Cookie c : cookies) {
            if (SESSION_COOKIE.equals(c.getName())) return c.getValue();
        }
        return "";
    }

    private static void writeSessionCookie(HttpServletRequest req, HttpServletResponse res, String value, int maxAgeSeconds) {
        String forwardedProto = req.getHeader("X-Forwarded-Proto");
        boolean secure = req.isSecure() || "https".equalsIgnoreCase(forwardedProto);
        ResponseCookie cookie = ResponseCookie.from(SESSION_COOKIE, value)
                .httpOnly(true)
                .secure(secure)
                .sameSite("Lax")
                .path("/")
                .maxAge(maxAgeSeconds)
                .build();
        res.addHeader(HttpHeaders.SET_COOKIE, cookie.toString());
    }
}
