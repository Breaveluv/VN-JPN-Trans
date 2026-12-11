package vn.jpvn.translate.config;

import java.time.LocalDate;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import org.springframework.stereotype.Service;

/** Giới hạn tần suất theo phút và hạn mức theo ngày theo IP / tài khoản để bảo vệ các endpoint AI và xác thực. */
@Service
public class RateLimitService {

    private static final long WINDOW_MS = 60_000L;

    private static final class Bucket {
        long windowStart;
        int count;
    }

    private final Map<String, Bucket> buckets = new ConcurrentHashMap<>();
    private final Map<String, AtomicInteger> dailyCounters = new ConcurrentHashMap<>();

    public boolean allow(String ip, String action, int maxPerMinute) {
        String key = (ip == null ? "local" : ip) + ":" + action;
        long now = System.currentTimeMillis();
        Bucket b = buckets.computeIfAbsent(key, k -> {
            Bucket nb = new Bucket();
            nb.windowStart = now;
            return nb;
        });
        synchronized (b) {
            if (now - b.windowStart >= WINDOW_MS) {
                b.windowStart = now;
                b.count = 1;
                return true;
            }
            if (b.count >= maxPerMinute) {
                return false;
            }
            b.count++;
            return true;
        }
    }

    public boolean allowDaily(String identity, String action, int maxPerDay) {
        String key = (identity == null ? "local" : identity) + ":" + action + ":" + LocalDate.now();
        AtomicInteger counter = dailyCounters.computeIfAbsent(key, k -> new AtomicInteger(0));
        return counter.incrementAndGet() <= maxPerDay;
    }
}
