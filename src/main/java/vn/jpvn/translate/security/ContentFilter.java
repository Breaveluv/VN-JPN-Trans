package vn.jpvn.translate.security;

import java.util.regex.Pattern;

/** Bộ lọc nội dung không phù hợp và chuẩn hóa ký tự phân tách prompt dùng chung cho toàn bộ backend Spring Boot. */
public final class ContentFilter {

    private static final Pattern BLOCKED_CONTENT = Pattern.compile(
            "(?i)(hack|ddos|malware|ransomware|exploit|\\bbomb?\\b|vũ khí|tự tử|ma túy|porn|xxx|\\bsex\\b|fuck|địt|đụ|lồn|cặc|死ね|殺す)");

    private ContentFilter() {}

    public static boolean isBlocked(String text) {
        return text != null && !text.isBlank() && BLOCKED_CONTENT.matcher(text).find();
    }

    /** Loại bỏ xuống dòng và trung hòa ngoặc vuông [ ] để ngăn tiêm tiêu đề giả vào prompt LLM. */
    public static String sanitizePromptDelimiter(String raw, int maxLen) {
        if (raw == null) return "";
        String clean = raw.replaceAll("[\\r\\n]+", " ")
                .replace('[', '(')
                .replace(']', ')')
                .trim();
        return (maxLen > 0 && clean.length() > maxLen) ? clean.substring(0, maxLen) : clean;
    }
}
