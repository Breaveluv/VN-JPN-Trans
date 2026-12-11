package vn.jpvn.translate.room;

import java.time.Instant;

/** Một phòng hội thoại (hỗ trợ tên chủ phòng, mật khẩu và giới hạn thời lượng theo gói). */
public record Room(
        String code,
        String language,
        Instant createdAt,
        String hostName,
        String password,
        String plan,
        int durationLimitMinutes) {

    public Room(String code, String language, Instant createdAt) {
        this(code, language, createdAt, "Chủ phòng", "", "free", 15);
    }

    public Room(String code, String language, Instant createdAt, String hostName, String password) {
        this(code, language, createdAt, hostName, password, "free", 15);
    }

    public boolean hasPassword() {
        return password != null && !password.isBlank();
    }

    public boolean isExpired() {
        if (createdAt == null) return false;
        long limitSeconds = Math.max(5, durationLimitMinutes) * 60L;
        return Instant.now().isAfter(createdAt.plusSeconds(limitSeconds));
    }
}
