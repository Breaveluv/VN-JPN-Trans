package vn.jpvn.translate.room;

import java.time.Instant;

/** Một phòng hội thoại. Bản 1 chỉ giữ trong bộ nhớ, chưa lưu vào cơ sở dữ liệu. */
public record Room(String code, String language, Instant createdAt) {}
