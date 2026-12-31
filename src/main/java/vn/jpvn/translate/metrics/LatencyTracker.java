package vn.jpvn.translate.metrics;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.stereotype.Service;
import vn.jpvn.translate.room.RoomService;

/**
 * Đo lường 2 chỉ số độ trễ theo đặc tả mục 5.3 (T08):
 * - Độ trễ đến bản dịch đầu tiên (mục tiêu < 2000ms)
 * - Độ trễ đến bản ổn định (mục tiêu < 4000ms)
 */
@Service
public class LatencyTracker {

    public static final long PROVISIONAL_TARGET_MS = 2000L;
    public static final long FINAL_TARGET_MS = 4000L;

    public record RoomMetrics(
            int provisionalCount,
            double avgProvisionalMs,
            double p50ProvisionalMs,
            double p95ProvisionalMs,
            double provisionalExceedRatePct,
            int finalCount,
            double avgFinalMs,
            double p50FinalMs,
            double p95FinalMs,
            double finalExceedRatePct) {}

    private final Map<String, List<Long>> provisionalByRoom = new ConcurrentHashMap<>();
    private final Map<String, List<Long>> finalByRoom = new ConcurrentHashMap<>();

    public void record(String roomCode, boolean provisional, long latencyMs) {
        if (roomCode == null || roomCode.isBlank() || latencyMs < 0) return;
        String code = RoomService.normalize(roomCode);
        Map<String, List<Long>> store = provisional ? provisionalByRoom : finalByRoom;
        List<Long> list = store.computeIfAbsent(code, k -> new ArrayList<>());
        synchronized (list) {
            list.add(latencyMs);
            if (list.size() > 500) {
                list.remove(0);
            }
        }
    }

    public RoomMetrics getMetrics(String roomCode) {
        String code = RoomService.normalize(roomCode);
        List<Long> prov = copy(provisionalByRoom.get(code));
        List<Long> fin = copy(finalByRoom.get(code));
        return new RoomMetrics(
                prov.size(),
                average(prov),
                percentile(prov, 50),
                percentile(prov, 95),
                exceedRate(prov, PROVISIONAL_TARGET_MS),
                fin.size(),
                average(fin),
                percentile(fin, 50),
                percentile(fin, 95),
                exceedRate(fin, FINAL_TARGET_MS)
        );
    }

    public void clear(String roomCode) {
        if (roomCode == null) return;
        String code = RoomService.normalize(roomCode);
        provisionalByRoom.remove(code);
        finalByRoom.remove(code);
    }

    private static List<Long> copy(List<Long> src) {
        if (src == null) return List.of();
        synchronized (src) {
            return new ArrayList<>(src);
        }
    }

    private static double average(List<Long> values) {
        if (values.isEmpty()) return 0.0;
        long sum = 0;
        for (long v : values) sum += v;
        return Math.round((sum * 10.0) / values.size()) / 10.0;
    }

    private static double percentile(List<Long> values, int p) {
        if (values.isEmpty()) return 0.0;
        List<Long> sorted = new ArrayList<>(values);
        Collections.sort(sorted);
        int idx = Math.min(sorted.size() - 1, Math.max(0, (int) Math.ceil((p / 100.0) * sorted.size()) - 1));
        return Math.round(sorted.get(idx) * 10.0) / 10.0;
    }

    private static double exceedRate(List<Long> values, long targetMs) {
        if (values.isEmpty()) return 0.0;
        long exceeded = values.stream().filter(v -> v > targetMs).count();
        return Math.round((exceeded * 1000.0) / values.size()) / 10.0;
    }
}
