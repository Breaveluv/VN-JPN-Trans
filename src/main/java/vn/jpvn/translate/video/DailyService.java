package vn.jpvn.translate.video;

import com.fasterxml.jackson.databind.JsonNode;
import java.time.Instant;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestTemplate;
import vn.jpvn.translate.config.JpVnProperties;
import vn.jpvn.translate.room.RoomService;

/**
 * Tích hợp Daily Video SDK (https://www.daily.co):
 * Tạo phòng gọi có thời hạn (2 giờ) và cấp meeting token cho người tham gia.
 */
@Service
public class DailyService {

    private static final Logger log = LoggerFactory.getLogger(DailyService.class);

    public record DailySession(boolean enabled, String roomUrl, String token, String message) {}

    private record CachedRoom(String url, long expiresAtEpochSec) {}

    private final JpVnProperties properties;
    private final RestTemplate restTemplate;
    private final Map<String, CachedRoom> roomUrls = new ConcurrentHashMap<>();

    public DailyService(JpVnProperties properties) {
        this.properties = properties;
        SimpleClientHttpRequestFactory rf = new SimpleClientHttpRequestFactory();
        rf.setConnectTimeout(4000);
        rf.setReadTimeout(12000);
        this.restTemplate = new RestTemplate(rf);
    }

    public boolean isEnabled() {
        return properties.hasDailyKey();
    }

    public DailySession createSession(String roomCode) {
        if (!isEnabled()) {
            return new DailySession(false, "", "",
                    "Chưa cấu hình DAILY_API_KEY. Thêm jpvn.daily.api-key trong application-local.properties để bật gọi video qua Daily.");
        }

        String normalized = RoomService.normalize(roomCode);
        String dailyRoomName = "jpvn-" + normalized.toLowerCase();
        long nowSec = Instant.now().getEpochSecond();
        long exp = nowSec + 14400; // 4 giờ tương thích gói Business

        try {
            CachedRoom cached = roomUrls.get(normalized);
            String roomUrl = (cached != null && cached.expiresAtEpochSec() > nowSec + 300) ? cached.url() : null;
            if (roomUrl == null) {
                roomUrl = ensureDailyRoom(dailyRoomName, exp);
                if (roomUrl != null && !roomUrl.isBlank()) {
                    roomUrls.put(normalized, new CachedRoom(roomUrl, exp));
                }
            }
            if (roomUrl == null || roomUrl.isBlank()) {
                return new DailySession(false, "", "", "Không thể tạo phòng trên Daily.");
            }
            String token = createMeetingToken(dailyRoomName, exp);
            return new DailySession(true, roomUrl, token, "Sẵn sàng kết nối Daily.");
        } catch (Exception e) {
            log.warn("Daily API error for room {}: {}", normalized, e.getMessage());
            return new DailySession(false, "", "", "Không thể kết nối dịch vụ video Daily lúc này.");
        }
    }

    public void removeRoomCache(String roomCode) {
        if (roomCode != null) {
            roomUrls.remove(RoomService.normalize(roomCode));
        }
    }

    private String ensureDailyRoom(String dailyRoomName, long exp) {
        HttpHeaders headers = authHeaders();
        Map<String, Object> body = Map.of(
                "name", dailyRoomName,
                "privacy", "private",
                "properties", Map.of(
                        "exp", exp,
                        "max_participants", 2,
                        "enable_chat", false
                )
        );
        try {
            ResponseEntity<JsonNode> res = restTemplate.postForEntity(
                    properties.getDaily().getApiUrl() + "/rooms",
                    new HttpEntity<>(body, headers),
                    JsonNode.class);
            return res.getBody() != null ? res.getBody().path("url").asText("") : "";
        } catch (Exception e) {
            // Nếu phòng đã tồn tại trên Daily, lấy lại URL của phòng đó
            ResponseEntity<JsonNode> getRes = restTemplate.exchange(
                    properties.getDaily().getApiUrl() + "/rooms/" + dailyRoomName,
                    org.springframework.http.HttpMethod.GET,
                    new HttpEntity<>(headers),
                    JsonNode.class);
            return getRes.getBody() != null ? getRes.getBody().path("url").asText("") : "";
        }
    }

    private String createMeetingToken(String dailyRoomName, long exp) {
        HttpHeaders headers = authHeaders();
        Map<String, Object> body = Map.of(
                "properties", Map.of(
                        "room_name", dailyRoomName,
                        "exp", exp
                )
        );
        ResponseEntity<JsonNode> res = restTemplate.postForEntity(
                properties.getDaily().getApiUrl() + "/meeting-tokens",
                new HttpEntity<>(body, headers),
                JsonNode.class);
        return res.getBody() != null ? res.getBody().path("token").asText("") : "";
    }

    private HttpHeaders authHeaders() {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        headers.setBearerAuth(properties.getDaily().getApiKey());
        return headers;
    }
}
