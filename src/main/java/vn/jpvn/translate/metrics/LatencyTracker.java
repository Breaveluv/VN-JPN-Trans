package vn.jpvn.translate.metrics;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.stereotype.Service;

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
            double provisionalExceedRatePct,
            int finalCount,
            double avgFinalMs,
            double finalExceedRatePct) {}

    private final Map<String, List<Long>> provisionalByRoom = new ConcurrentHashMap<>();
    private final Map<String, List<Long>> finalByRoom = new ConcurrentHashMap<>();

    public void record(String roomCode, boolean provisional, long latencyMs) {
        if (roomCode == null || latencyMs < 0) return;
        Map<String, List<Long>> store = provisional ? provisionalByRoom : finalByRoom;
        List<Long> list = store.computeIfAbsent(roomCode, k -> new ArrayList<>());
        synchronized (list) {
            list.add(latencyMs);
            if (list.size() > 500) {
                list.remove(0);
            }
        }
    }

    public RoomMetrics getMetrics(String roomCode) {
        List<Long> prov = copy(provisionalByRoom.get(roomCode));
        List<Long> fin = copy(finalByRoom.get(roomCode));
        return new RoomMetrics(
                prov.size(),
                average(prov),
                exceedRate(prov, PROVISIONAL_TARGET_MS),
                fin.size(),
                average(fin),
                exceedRate(fin, FINAL_TARGET_MS)
        );
    }

    public void clear(String roomCode) {
        if (roomCode == null) return;
        provisionalByRoom.remove(roomCode);
        finalByRoom.remove(roomCode);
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

    private static double exceedRate(List<Long> values, long targetMs) {
        if (values.isEmpty()) return 0.0;
        long exceeded = values.stream().filter(v -> v > targetMs).count();
        return Math.round((exceeded * 1000.0) / values.size()) / 10.0;
    }
}
