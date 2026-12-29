package vn.jpvn.translate.auth;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;
import org.springframework.stereotype.Service;
import vn.jpvn.translate.room.RoomService;

/** Quản lý tài khoản đăng nhập và gói người dùng (Free / Pro / Business) ở phía Spring Boot. */
@Service
public class UserAccountService {

    private static final Pattern EMAIL_RE = Pattern.compile("^[^\\s@]+@[^\\s@]+\\.[^\\s@]{2,}$");
    private static final long SESSION_TTL_MS = 30L * 24 * 60 * 60 * 1000;
    private static final int PBKDF2_ITERATIONS = 100_000;
    private static final int PBKDF2_KEY_BITS = 256;
    private static final String DUMMY_SALT = "00".repeat(16);

    public record UserProfile(String email, String name, String plan, int maxMinutes, long createdAt) {}

    private static final class StoredUser {
        final String email;
        final String name;
        final String salt;
        final String passHash;
        final long createdAt;
        volatile String plan;

        StoredUser(String email, String name, String salt, String passHash, String plan, long createdAt) {
            this.email = email;
            this.name = name;
            this.salt = salt;
            this.passHash = passHash;
            this.plan = plan;
            this.createdAt = createdAt;
        }

        UserProfile toProfile() {
            String safePlan = RoomService.normalizePlan(plan);
            return new UserProfile(email, name, safePlan, RoomService.maxMinutesForPlan(safePlan), createdAt);
        }
    }

    private record SessionEntry(String email, long expiresAt) {}

    public record AuthResult(boolean ok, String error, UserProfile user, String token) {}

    public record GlossaryItem(String id, String name, String content, long updatedAt) {}

    public record GlossaryResult(boolean ok, int status, String error, GlossaryItem glossary, List<GlossaryItem> glossaries) {}

    public record MemoryItem(
            String id,
            String sourceLang,
            String targetLang,
            String tone,
            String sourceText,
            String correctedText,
            String contextNote,
            long updatedAt) {}

    public record MemoryResult(boolean ok, int status, String error, MemoryItem item, List<MemoryItem> items) {}

    private static final int MAX_GLOSSARIES_PER_USER = 20;
    private static final int MAX_GLOSSARY_NAME_CHARS = 60;
    private static final int MAX_GLOSSARY_CONTENT_CHARS = 4000;
    private static final int MAX_MEMORY_PER_USER = 100;

    private final SecureRandom random = new SecureRandom();
    private final Map<String, StoredUser> users = new ConcurrentHashMap<>();
    private final Map<String, SessionEntry> sessions = new ConcurrentHashMap<>();
    private final Map<String, List<GlossaryItem>> userGlossaries = new ConcurrentHashMap<>();
    private final Map<String, List<MemoryItem>> userMemory = new ConcurrentHashMap<>();

    public AuthResult register(String rawEmail, String rawName, String password) {
        String email = rawEmail == null ? "" : rawEmail.trim().toLowerCase();
        String name = rawName == null ? "" : rawName.trim();
        if (!EMAIL_RE.matcher(email).matches()) {
            return new AuthResult(false, "Email không hợp lệ.", null, null);
        }
        if (name.isEmpty()) {
            return new AuthResult(false, "Vui lòng nhập tên hiển thị.", null, null);
        }
        if (password == null || password.length() < 6) {
            return new AuthResult(false, "Mật khẩu cần tối thiểu 6 ký tự.", null, null);
        }
        if (users.containsKey(email)) {
            return new AuthResult(false, "Email này đã được đăng ký.", null, null);
        }
        String salt = randomHex(16);
        String hash = pbkdf2(password, salt, PBKDF2_ITERATIONS);
        StoredUser u = new StoredUser(email, name.length() > 40 ? name.substring(0, 40) : name, salt, hash, "free", Instant.now().toEpochMilli());
        if (users.putIfAbsent(email, u) != null) {
            return new AuthResult(false, "Email này đã được đăng ký.", null, null);
        }
        String token = issueSession(email);
        return new AuthResult(true, null, u.toProfile(), token);
    }

    public AuthResult login(String rawEmail, String password) {
        String email = rawEmail == null ? "" : rawEmail.trim().toLowerCase();
        StoredUser u = users.get(email);
        String safePwd = password == null ? "" : password;
        // Luôn chạy PBKDF2 để thời gian phản hồi tương đương, tránh dò email tồn tại
        String check = pbkdf2(safePwd, u != null ? u.salt : DUMMY_SALT, PBKDF2_ITERATIONS);
        if (u == null || password == null || !MessageDigest.isEqual(check.getBytes(StandardCharsets.UTF_8), u.passHash.getBytes(StandardCharsets.UTF_8))) {
            return new AuthResult(false, "Email hoặc mật khẩu không đúng.", null, null);
        }
        String token = issueSession(email);
        return new AuthResult(true, null, u.toProfile(), token);
    }

    public Optional<UserProfile> findBySession(String token) {
        if (token == null || token.isBlank()) return Optional.empty();
        SessionEntry s = sessions.get(token);
        if (s == null) return Optional.empty();
        if (s.expiresAt() < System.currentTimeMillis()) {
            sessions.remove(token);
            return Optional.empty();
        }
        StoredUser u = users.get(s.email());
        return u == null ? Optional.empty() : Optional.of(u.toProfile());
    }

    public Optional<UserProfile> updatePlan(String token, String plan) {
        if (token == null || token.isBlank()) return Optional.empty();
        SessionEntry s = sessions.get(token);
        if (s == null || s.expiresAt() < System.currentTimeMillis()) return Optional.empty();
        StoredUser u = users.get(s.email());
        if (u == null) return Optional.empty();
        u.plan = RoomService.normalizePlan(plan);
        return Optional.of(u.toProfile());
    }

    public void logout(String token) {
        if (token != null && !token.isBlank()) sessions.remove(token);
    }

    public GlossaryResult listGlossaries(String sessionToken) {
        Optional<UserProfile> user = findBySession(sessionToken);
        if (user.isEmpty()) {
            return new GlossaryResult(false, 401, "Vui lòng đăng nhập để quản lý Glossary.", null, List.of());
        }
        List<GlossaryItem> list = userGlossaries.get(user.get().email());
        if (list == null) {
            return new GlossaryResult(true, 200, null, null, List.of());
        }
        synchronized (list) {
            return new GlossaryResult(true, 200, null, null, List.copyOf(list));
        }
    }

    public GlossaryResult saveGlossary(String sessionToken, String id, String rawName, String rawContent) {
        Optional<UserProfile> user = findBySession(sessionToken);
        if (user.isEmpty()) {
            return new GlossaryResult(false, 401, "Vui lòng đăng nhập để quản lý Glossary.", null, List.of());
        }
        String name = rawName == null ? "" : rawName.trim();
        String content = rawContent == null ? "" : rawContent.trim();
        if (name.isEmpty() || content.isEmpty()) {
            return new GlossaryResult(false, 400, "Vui lòng nhập đầy đủ tên bộ thuật ngữ và nội dung.", null, List.of());
        }
        if (name.length() > MAX_GLOSSARY_NAME_CHARS) {
            name = name.substring(0, MAX_GLOSSARY_NAME_CHARS);
        }
        if (content.length() > MAX_GLOSSARY_CONTENT_CHARS) {
            content = content.substring(0, MAX_GLOSSARY_CONTENT_CHARS);
        }
        String email = user.get().email();
        String itemId = (id == null || id.isBlank()) ? randomHex(8) : id.trim();
        GlossaryItem item = new GlossaryItem(itemId, name, content, Instant.now().toEpochMilli());

        List<GlossaryItem> list = userGlossaries.computeIfAbsent(email, k -> new ArrayList<>());
        synchronized (list) {
            list.removeIf(g -> g.id().equals(itemId));
            list.add(0, item);
            if (list.size() > MAX_GLOSSARIES_PER_USER) {
                list.subList(MAX_GLOSSARIES_PER_USER, list.size()).clear();
            }
            return new GlossaryResult(true, 200, null, item, List.copyOf(list));
        }
    }

    public GlossaryResult deleteGlossary(String sessionToken, String id) {
        Optional<UserProfile> user = findBySession(sessionToken);
        if (user.isEmpty()) {
            return new GlossaryResult(false, 401, "Vui lòng đăng nhập để quản lý Glossary.", null, List.of());
        }
        String email = user.get().email();
        List<GlossaryItem> list = userGlossaries.get(email);
        if (list == null) {
            return new GlossaryResult(true, 200, null, null, List.of());
        }
        synchronized (list) {
            if (id != null && !id.isBlank()) {
                list.removeIf(g -> g.id().equals(id.trim()));
            }
            return new GlossaryResult(true, 200, null, null, List.copyOf(list));
        }
    }

    public MemoryResult listMemory(String sessionToken) {
        Optional<UserProfile> user = findBySession(sessionToken);
        if (user.isEmpty()) {
            return new MemoryResult(false, 401, "Vui lòng đăng nhập để quản lý Bộ nhớ dịch.", null, List.of());
        }
        List<MemoryItem> list = userMemory.get(user.get().email());
        if (list == null) {
            return new MemoryResult(true, 200, null, null, List.of());
        }
        synchronized (list) {
            return new MemoryResult(true, 200, null, null, List.copyOf(list));
        }
    }

    public MemoryResult saveMemory(
            String sessionToken,
            String id,
            String sourceLang,
            String targetLang,
            String tone,
            String rawSourceText,
            String rawCorrectedText,
            String rawContextNote) {
        Optional<UserProfile> user = findBySession(sessionToken);
        if (user.isEmpty()) {
            return new MemoryResult(false, 401, "Vui lòng đăng nhập để lưu Bộ nhớ dịch.", null, List.of());
        }
        String srcText = rawSourceText == null ? "" : rawSourceText.trim();
        String dstText = rawCorrectedText == null ? "" : rawCorrectedText.trim();
        if (srcText.isEmpty() || dstText.isEmpty()) {
            return new MemoryResult(false, 400, "Vui lòng nhập đầy đủ câu gốc và bản dịch đúng ý.", null, List.of());
        }
        if (srcText.length() > 500) srcText = srcText.substring(0, 500);
        if (dstText.length() > 800) dstText = dstText.substring(0, 800);
        String note = rawContextNote == null ? "" : rawContextNote.replaceAll("[\\r\\n]+", " ").trim();
        if (note.length() > 200) note = note.substring(0, 200);
        String src = vn.jpvn.translate.speech.LanguageDetector.normalize(sourceLang);
        String dst = (targetLang == null || targetLang.isBlank())
                ? vn.jpvn.translate.speech.LanguageDetector.opposite(src)
                : vn.jpvn.translate.speech.LanguageDetector.normalize(targetLang);
        String safeTone = vn.jpvn.translate.translation.TranslationService.normalizeTone(tone);
        String itemId = (id == null || id.isBlank()) ? randomHex(8) : id.trim();
        MemoryItem item = new MemoryItem(itemId, src, dst, safeTone, srcText, dstText, note, Instant.now().toEpochMilli());

        List<MemoryItem> list = userMemory.computeIfAbsent(user.get().email(), k -> new ArrayList<>());
        synchronized (list) {
            list.removeIf(m -> m.id().equals(itemId));
            list.add(0, item);
            if (list.size() > MAX_MEMORY_PER_USER) {
                list.subList(MAX_MEMORY_PER_USER, list.size()).clear();
            }
            return new MemoryResult(true, 200, null, item, List.copyOf(list));
        }
    }

    public MemoryResult deleteMemory(String sessionToken, String id) {
        Optional<UserProfile> user = findBySession(sessionToken);
        if (user.isEmpty()) {
            return new MemoryResult(false, 401, "Vui lòng đăng nhập.", null, List.of());
        }
        List<MemoryItem> list = userMemory.get(user.get().email());
        if (list == null) {
            return new MemoryResult(true, 200, null, null, List.of());
        }
        synchronized (list) {
            if (id != null && !id.isBlank()) {
                list.removeIf(m -> m.id().equals(id.trim()));
            }
            return new MemoryResult(true, 200, null, null, List.copyOf(list));
        }
    }

    private String issueSession(String email) {
        String token = randomHex(32);
        sessions.put(token, new SessionEntry(email, System.currentTimeMillis() + SESSION_TTL_MS));
        return token;
    }

    private String randomHex(int byteLen) {
        byte[] bytes = new byte[byteLen];
        random.nextBytes(bytes);
        return HexFormat.of().formatHex(bytes);
    }

    public static String pbkdf2(String password, String saltHex, int iterations) {
        try {
            byte[] salt = HexFormat.of().parseHex(saltHex);
            PBEKeySpec spec = new PBEKeySpec(password.toCharArray(), salt, iterations, PBKDF2_KEY_BITS);
            SecretKeyFactory skf = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256");
            return HexFormat.of().formatHex(skf.generateSecret(spec).getEncoded());
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    public static String sha256(String input) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(md.digest(input.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }
}
