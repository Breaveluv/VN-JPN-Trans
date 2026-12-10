package vn.jpvn.translate.speech;

/**
 * Nhận diện nhanh tiếng Nhật ("ja") hay tiếng Việt ("vi") dựa trên tập ký tự.
 */
public final class LanguageDetector {

    private LanguageDetector() {}

    public static String detect(String text, String fallback) {
        if (text == null || text.isBlank()) {
            return normalize(fallback);
        }
        int jpChars = 0;
        int latinChars = 0;
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if ((c >= 0x3040 && c <= 0x309F)       // Hiragana
                    || (c >= 0x30A0 && c <= 0x30FF) // Katakana
                    || (c >= 0x4E00 && c <= 0x9FFF)) { // CJK Unified Ideographs
                jpChars++;
            } else if (Character.isLetter(c)) {
                latinChars++;
            }
        }
        if (jpChars > 0 && jpChars >= latinChars / 3) {
            return "ja";
        }
        if (latinChars > 0) {
            return "vi";
        }
        return normalize(fallback);
    }

    public static String opposite(String lang) {
        return "ja".equals(normalize(lang)) ? "vi" : "ja";
    }

    public static String normalize(String lang) {
        if (lang == null) return "vi";
        String lower = lang.trim().toLowerCase();
        if (lower.startsWith("ja") || lower.contains("jp") || lower.contains("日本")) {
            return "ja";
        }
        return "vi";
    }
}
