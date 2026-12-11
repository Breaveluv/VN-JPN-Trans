package vn.jpvn.translate.room;

import java.time.Instant;

/** Một phòng hội thoại (hỗ trợ tên chủ phòng và mật khẩu tùy chọn). */
public record Room(String code, String language, Instant createdAt, String hostName, String password) {

    public Room(String code, String language, Instant createdAt) {
        this(code, language, createdAt, "Chủ phòng", "");
    }

    public boolean hasPassword() {
        return password != null && !password.isBlank();
    }
}
