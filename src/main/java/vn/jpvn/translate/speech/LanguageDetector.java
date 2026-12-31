package vn.jpvn.translate.speech;

import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Nhận diện và chuẩn hóa 5 ngôn ngữ: Tiếng Việt (vi), Tiếng Nhật (ja), Tiếng Anh (en), Tiếng Hàn (ko), Tiếng Trung (zh).
 */
public final class LanguageDetector {

    private static final Pattern EN_WORD_RE = Pattern.compile("[a-z]{2,}");

    private static final Set<String> COMMON_EN_WORDS = Set.of(
            "the", "and", "or", "but", "if", "then", "because", "while",
            "is", "are", "am", "was", "were", "be", "been", "being",
            "will", "would", "can", "could", "should", "must", "may", "might",
            "have", "has", "had", "do", "does", "did",
            "this", "that", "these", "those", "with", "from", "for", "into", "over", "after", "before", "between",
            "you", "your", "we", "our", "they", "their", "he", "she", "it", "my", "his", "her",
            "please", "thank", "thanks", "hello", "good", "morning", "afternoon",
            "meeting", "project", "deploy", "server", "update", "review", "check", "pull", "request",
            "today", "tomorrow", "yesterday", "week", "friday", "monday", "schedule",
            "let", "about", "what", "when", "where", "which", "who", "how", "why", "not", "yes", "sorry");

    private static final String VIETNAMESE_DIACRITICS =
            "ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ"
            + "ĂÂĐÊÔƠƯÀÁẢÃẠẰẮẲẴẶẦẤẨẪẬÈÉẺẼẸỀẾỂỄỆÌÍỈĨỊÒÓỎÕỌỒỐỔỖỘỜỚỞỠỢÙÚỦŨỤỪỨỬỮỰỲÝỶỸỴ";

    public static final Map<String, String> DISPLAY_NAMES = Map.of(
            "vi", "Tiếng Việt",
            "ja", "日本語",
            "en", "English",
            "ko", "한국어",
            "zh", "中文"
    );

    private LanguageDetector() {}

    public static String detect(String text, String fallback) {
        if (text == null || text.isBlank()) {
            return normalize(fallback);
        }
        int kanaChars = 0;
        int hangulChars = 0;
        int cjkChars = 0;
        int viDiacriticChars = 0;
        int latinChars = 0;

        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if ((c >= 0x3040 && c <= 0x309F) || (c >= 0x30A0 && c <= 0x30FF)) {
                kanaChars++;
            } else if ((c >= 0xAC00 && c <= 0xD7AF) || (c >= 0x1100 && c <= 0x11FF) || (c >= 0x3130 && c <= 0x318F)) {
                hangulChars++;
            } else if (c >= 0x4E00 && c <= 0x9FFF) {
                cjkChars++;
            } else if (VIETNAMESE_DIACRITICS.indexOf(c) >= 0) {
                viDiacriticChars++;
                latinChars++;
            } else if ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z')) {
                latinChars++;
            }
        }

        if (kanaChars > 0) return "ja";
        if (hangulChars > 0) return "ko";
        if (cjkChars > 0 && cjkChars >= latinChars / 3) {
            // CJK thuần không có Hiragana/Katakana -> tiếng Trung (trừ khi gợi ý là tiếng Nhật)
            return "ja".equals(normalize(fallback)) ? "ja" : "zh";
        }
        if (viDiacriticChars > 0) return "vi";
        if (latinChars > 0) {
            String fb = normalize(fallback);
            if (!"vi".equals(fb)) return "en";
            // Nếu fallback là "vi" nhưng văn bản hoàn toàn không có dấu tiếng Việt và khớp từ khóa tiếng Anh -> nhận là "en"
            Matcher wm = EN_WORD_RE.matcher(text.toLowerCase());
            int wordCount = 0;
            int enHits = 0;
            while (wm.find()) {
                wordCount++;
                if (COMMON_EN_WORDS.contains(wm.group())) enHits++;
            }
            if (wordCount > 0 && (enHits >= 2 || (wordCount <= 4 && enHits >= 1))) {
                return "en";
            }
            return "vi";
        }
        return normalize(fallback);
    }

    public static String opposite(String lang) {
        return opposite(lang, null);
    }

    public static String opposite(String lang, String fallbackLang) {
        String src = normalize(lang);
        if (fallbackLang != null && !fallbackLang.isBlank()) {
            String fb = normalize(fallbackLang);
            if (!fb.equals(src)) return fb;
        }
        return "vi".equals(src) ? "ja" : "vi";
    }

    public static String normalize(String lang) {
        if (lang == null || lang.isBlank()) return "vi";
        String lower = lang.trim().toLowerCase();
        if (lower.startsWith("ja") || lower.contains("jp") || lower.contains("日本") || lower.contains("nhật")) {
            return "ja";
        }
        if (lower.startsWith("en") || lower.contains("anh") || lower.contains("english")) {
            return "en";
        }
        if (lower.startsWith("ko") || lower.contains("kr") || lower.contains("한국") || lower.contains("hàn")) {
            return "ko";
        }
        if (lower.startsWith("zh") || lower.contains("cn") || lower.contains("中文") || lower.contains("trung")) {
            return "zh";
        }
        return "vi";
    }

    public static String displayName(String code) {
        return DISPLAY_NAMES.getOrDefault(normalize(code), "Tiếng Việt");
    }
}
