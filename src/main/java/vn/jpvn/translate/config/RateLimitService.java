package vn.jpvn.translate.config;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.stereotype.Service;

/** Giới hạn tần suất theo IP (cửa sổ 60 giây) để bảo vệ các endpoint AI và xác thực. */
@Service
public class RateLimitService {

    private static final long WINDOW_MS = 60_000L;

    private static final class Bucket {
        long windowStart;
        int count;
    }

    private final Map<String, Bucket> buckets = new ConcurrentHashMap<>();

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
}
