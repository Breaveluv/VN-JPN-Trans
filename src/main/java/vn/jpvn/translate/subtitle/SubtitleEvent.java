package vn.jpvn.translate.subtitle;

import java.time.LocalTime;
import java.time.format.DateTimeFormatter;

public record SubtitleEvent(
        String utteranceId,
        String roomCode,
        String speaker,
        String sourceLang,
        String targetLang,
        String originalText,
        String translatedText,
        boolean provisional,
        long latencyMs,
        String provider,
        String time) {

    private static final DateTimeFormatter TIME_FMT = DateTimeFormatter.ofPattern("HH:mm:ss");

    public static String nowFormatted() {
        return LocalTime.now().format(TIME_FMT);
    }
}
