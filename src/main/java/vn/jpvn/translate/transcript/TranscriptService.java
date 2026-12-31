package vn.jpvn.translate.transcript;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import vn.jpvn.translate.room.RoomService;
import vn.jpvn.translate.subtitle.SubtitleEvent;

/**
 * Lưu trữ và xuất bản ghi hội thoại song ngữ (F07).
 * Tự động lưu bền vững vào MongoDB khi có kết nối, và giữ cache bộ nhớ khi chạy offline/test.
 */
@Service
public class TranscriptService {

    private static final Logger log = LoggerFactory.getLogger(TranscriptService.class);

    public record Entry(
            String utteranceId,
            String time,
            String speaker,
            String sourceLang,
            String targetLang,
            String originalText,
            String translatedText,
            Instant recordedAt) {}

    private final Map<String, List<Entry>> transcriptsByRoom = new ConcurrentHashMap<>();
    private final TranscriptRepository transcriptRepository;

    public TranscriptService() {
        this.transcriptRepository = null;
    }

    @Autowired
    public TranscriptService(@Autowired(required = false) TranscriptRepository transcriptRepository) {
        this.transcriptRepository = transcriptRepository;
    }

    public void recordFinal(SubtitleEvent event) {
        if (event == null || event.provisional() || event.originalText() == null || event.originalText().isBlank()) {
            return;
        }
        String code = RoomService.normalize(event.roomCode());
        Entry entry = new Entry(
                event.utteranceId(),
                event.time(),
                event.speaker(),
                event.sourceLang(),
                event.targetLang(),
                event.originalText(),
                event.translatedText(),
                Instant.now());

        List<Entry> list = transcriptsByRoom.computeIfAbsent(code, k -> Collections.synchronizedList(new ArrayList<>()));
        synchronized (list) {
            list.removeIf(e -> e.utteranceId().equals(event.utteranceId()));
            list.add(entry);
        }

        if (transcriptRepository != null) {
            try {
                transcriptRepository.save(new TranscriptDocument(code, entry));
            } catch (Exception e) {
                log.debug("MongoDB unavailable while saving transcript for {}: {}", code, e.getMessage());
            }
        }
    }

    public List<Entry> getEntries(String roomCode) {
        String code = RoomService.normalize(roomCode);
        if (transcriptRepository != null) {
            try {
                List<TranscriptDocument> docs = transcriptRepository.findByRoomCodeOrderByRecordedAtAsc(code);
                if (!docs.isEmpty()) {
                    return docs.stream().map(TranscriptDocument::toEntry).toList();
                }
            } catch (Exception e) {
                log.debug("MongoDB unavailable while reading transcript for {}: {}", code, e.getMessage());
            }
        }
        List<Entry> list = transcriptsByRoom.get(code);
        if (list == null) return List.of();
        synchronized (list) {
            return new ArrayList<>(list);
        }
    }

    public List<Entry> getRecentEntries(String roomCode, int maxCount) {
        if (maxCount <= 0) return List.of();
        String code = RoomService.normalize(roomCode);
        List<Entry> cached = transcriptsByRoom.get(code);
        if (cached != null) {
            synchronized (cached) {
                if (!cached.isEmpty()) {
                    int from = Math.max(0, cached.size() - maxCount);
                    return new ArrayList<>(cached.subList(from, cached.size()));
                }
            }
        }
        List<Entry> all = getEntries(code);
        if (all.size() <= maxCount) return all;
        return all.subList(all.size() - maxCount, all.size());
    }

    public String exportAsText(String roomCode) {
        String code = RoomService.normalize(roomCode);
        List<Entry> entries = getEntries(code);
        StringBuilder sb = new StringBuilder();
        sb.append("==================================================\n");
        sb.append("JP-VN TRANSLATE · BẢN GHI HỘI THOẠI SONG NGỮ\n");
        sb.append("Mã phòng: ").append(code).append("\n");
        sb.append("Tổng số câu: ").append(entries.size()).append("\n");
        sb.append("==================================================\n\n");

        if (entries.isEmpty()) {
            sb.append("(Chưa có câu hội thoại nào được ghi nhận trong phòng này.)\n");
            return sb.toString();
        }

        for (Entry e : entries) {
            sb.append("[").append(e.time()).append("] ")
              .append(e.speaker()).append(" (").append(e.sourceLang().toUpperCase()).append(" -> ")
              .append(e.targetLang().toUpperCase()).append(")\n");
            sb.append("  Gốc : ").append(e.originalText()).append("\n");
            sb.append("  Dịch: ").append(e.translatedText()).append("\n\n");
        }
        return sb.toString();
    }

    public String exportAsSubtitle(String roomCode, String format) {
        boolean isVtt = "vtt".equalsIgnoreCase(format);
        List<Entry> entries = getEntries(roomCode);
        StringBuilder sb = new StringBuilder();
        if (isVtt) {
            sb.append("WEBVTT\n\n");
        }
        long baseEpochMs = (!entries.isEmpty() && entries.get(0).recordedAt() != null)
                ? entries.get(0).recordedAt().toEpochMilli()
                : 0L;
        long[] offsets = new long[entries.size()];
        for (int i = 0; i < entries.size(); i++) {
            Entry e = entries.get(i);
            long candidate = (e.recordedAt() != null && baseEpochMs > 0)
                    ? Math.max(0L, e.recordedAt().toEpochMilli() - baseEpochMs)
                    : i * 4000L;
            if (i > 0 && candidate <= offsets[i - 1]) {
                candidate = offsets[i - 1] + 4000L;
            }
            offsets[i] = candidate;
        }
        for (int i = 0; i < entries.size(); i++) {
            Entry e = entries.get(i);
            long startMs = offsets[i];
            long nextStart = (i + 1 < entries.size()) ? offsets[i + 1] : (startMs + 4000L);
            long endCap = (nextStart - 100L > startMs + 1000L) ? (nextStart - 100L) : (startMs + 4000L);
            long endMs = Math.max(startMs + 1500L, Math.min(startMs + 6000L, endCap));
            if (!isVtt) {
                sb.append(i + 1).append('\n');
            }
            sb.append(formatCueTime(startMs, isVtt)).append(" --> ").append(formatCueTime(endMs, isVtt)).append('\n');
            String speaker = (e.speaker() == null ? "Speaker" : e.speaker()).replaceAll("\\r?\\n", " ").trim();
            String orig = (e.originalText() == null ? "" : e.originalText()).replaceAll("\\r?\\n", " ").trim();
            String trans = (e.translatedText() == null ? "" : e.translatedText()).replaceAll("\\r?\\n", " ").trim();
            sb.append(speaker).append(": ").append(orig).append('\n');
            if (!trans.isEmpty() && !trans.equals(orig)) {
                sb.append(trans).append('\n');
            }
            sb.append('\n');
        }
        return sb.toString();
    }

    private static String formatCueTime(long ms, boolean isVtt) {
        long safe = Math.max(0L, ms);
        long h = safe / 3_600_000L;
        long m = (safe % 3_600_000L) / 60_000L;
        long s = (safe % 60_000L) / 1_000L;
        long rem = safe % 1_000L;
        char sep = isVtt ? '.' : ',';
        return String.format("%02d:%02d:%02d%c%03d", h, m, s, sep, rem);
    }

    public void clear(String roomCode) {
        if (roomCode != null) {
            String code = RoomService.normalize(roomCode);
            transcriptsByRoom.remove(code);
            if (transcriptRepository != null) {
                try {
                    transcriptRepository.deleteByRoomCode(code);
                } catch (Exception ignored) {}
            }
        }
    }
}
