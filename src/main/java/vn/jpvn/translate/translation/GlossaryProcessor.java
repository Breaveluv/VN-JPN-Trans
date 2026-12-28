package vn.jpvn.translate.translation;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Bộ xử lý bảng thuật ngữ (Glossary) đa ngôn ngữ chuẩn đồng bộ với Cloudflare Worker:
 * - Khớp theo ranh giới từ Latin (không làm hỏng từ chứa tiền tố như "email", "daily" khi glossary có "AI")
 * - Khớp tự nhiên với chữ CJK (Nhật / Trung / Hàn) liền mạch không có dấu cách
 * - Ưu tiên cụm từ dài trước, khôi phục placeholder không phân biệt hoa/thường và an toàn với ký tự $ / \
 */
public final class GlossaryProcessor {

    public record MaskedText(String maskedText, Map<String, String> placeholders, int hits) {}

    private GlossaryProcessor() {}

    public static Map<String, String> parse(String raw) {
        Map<String, String> map = new LinkedHashMap<>();
        if (raw == null || raw.isBlank()) {
            return map;
        }
        for (String line : raw.split("\\r?\\n")) {
            String trimmed = line.trim();
            if (trimmed.isEmpty() || trimmed.startsWith("#")) {
                continue;
            }
            int eq = trimmed.indexOf('=');
            if (eq <= 0) {
                eq = trimmed.indexOf(':');
            }
            if (eq > 0 && eq < trimmed.length() - 1) {
                String k = trimmed.substring(0, eq).trim();
                String v = trimmed.substring(eq + 1).trim();
                if (!k.isEmpty() && !v.isEmpty()) {
                    map.put(k, v);
                }
            }
        }
        return map;
    }

    public static MaskedText applyPlaceholders(String text, Map<String, String> glossary) {
        if (text == null || text.isEmpty() || glossary == null || glossary.isEmpty()) {
            return new MaskedText(text == null ? "" : text, Map.of(), 0);
        }
        String working = text;
        Map<String, String> placeholders = new LinkedHashMap<>();
        int idx = 0;
        int hits = 0;

        List<Map.Entry<String, String>> entries = new ArrayList<>(glossary.entrySet());
        entries.sort(Comparator.comparingInt((Map.Entry<String, String> e) -> e.getKey().length()).reversed());

        for (Map.Entry<String, String> entry : entries) {
            String term = entry.getKey();
            if (term == null || term.isEmpty()) {
                continue;
            }
            Pattern p = buildTermPattern(term);
            Matcher matcher = p.matcher(working);
            if (matcher.find()) {
                String token = "__GLOSS_" + (idx++) + "__";
                working = p.matcher(working).replaceAll(Matcher.quoteReplacement(token));
                placeholders.put(token, entry.getValue() == null ? "" : entry.getValue());
                hits++;
            }
        }
        return new MaskedText(working, placeholders, hits);
    }

    public static String restorePlaceholders(String translated, Map<String, String> placeholders) {
        if (translated == null || translated.isEmpty() || placeholders == null || placeholders.isEmpty()) {
            return translated == null ? "" : translated;
        }
        String out = translated;
        for (Map.Entry<String, String> entry : placeholders.entrySet()) {
            Pattern tokenRe = Pattern.compile(Pattern.quote(entry.getKey()), Pattern.CASE_INSENSITIVE);
            out = tokenRe.matcher(out).replaceAll(Matcher.quoteReplacement(entry.getValue()));
        }
        return out;
    }

    private static Pattern buildTermPattern(String term) {
        boolean startLatin = isAsciiWordChar(term.charAt(0));
        boolean endLatin = isAsciiWordChar(term.charAt(term.length() - 1));
        String prefix = startLatin ? "(?<![A-Za-z0-9_])" : "";
        String suffix = endLatin ? "(?![A-Za-z0-9_])" : "";
        return Pattern.compile(
                prefix + Pattern.quote(term) + suffix,
                Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);
    }

    private static boolean isAsciiWordChar(char c) {
        return (c >= 'A' && c <= 'Z')
                || (c >= 'a' && c <= 'z')
                || (c >= '0' && c <= '9')
                || c == '_';
    }
}
