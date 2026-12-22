package vn.jpvn.translate.room;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

@Service
public class RoomService {

    private static final Logger log = LoggerFactory.getLogger(RoomService.class);
    // Bỏ các ký tự dễ nhầm như 0/O, 1/I
    private static final String ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

    public static final int MAX_PARTICIPANTS = 2;
    private static final long POST_MEETING_READ_TTL_MS = 15L * 60 * 1000;

    private record ExpiringToken(String token, long expiresAtMs) {}

    private final SecureRandom random = new SecureRandom();
    private final Map<String, Room> rooms = new ConcurrentHashMap<>();
    private final Map<String, Set<String>> roomParticipants = new ConcurrentHashMap<>();
    private final Map<String, Set<String>> roomTokens = new ConcurrentHashMap<>();
    private final Map<String, ExpiringToken> endedTranscriptTokens = new ConcurrentHashMap<>();
    private final RoomRepository roomRepository;

    public RoomService() {
        this.roomRepository = null;
    }

    @Autowired
    public RoomService(@Autowired(required = false) RoomRepository roomRepository) {
        this.roomRepository = roomRepository;
    }

    public static int maxMinutesForPlan(String plan) {
        if (plan == null) return 15;
        return switch (plan.trim().toLowerCase()) {
            case "pro" -> 60;
            case "business" -> 240;
            default -> 15;
        };
    }

    public static String normalizePlan(String plan) {
        if (plan == null) return "free";
        String p = plan.trim().toLowerCase();
        return ("pro".equals(p) || "business".equals(p)) ? p : "free";
    }

    public Room create(String language) {
        return create(language, "Chủ phòng", "", "free", 15);
    }

    public Room create(String language, String hostName, String password) {
        return create(language, hostName, password, "free", 15);
    }

    public Room create(String language, String hostName, String password, String plan, int requestedMinutes) {
        String code;
        do {
            code = randomCode();
        } while (rooms.containsKey(code));
        String safeHost = (hostName == null || hostName.isBlank()) ? "Chủ phòng" : hostName.trim();
        String safePwd = hashPasswordIfPresent(password);
        String safePlan = normalizePlan(plan);
        int maxMin = maxMinutesForPlan(safePlan);
        int safeDuration = (requestedMinutes >= 5) ? Math.min(maxMin, requestedMinutes) : maxMin;
        Room room = new Room(code, language, Instant.now(), safeHost, safePwd, safePlan, safeDuration);
        rooms.put(code, room);
        if (roomRepository != null) {
            try {
                roomRepository.save(new RoomDocument(room.code(), room.language(), safeHost, safePwd, safePlan, safeDuration, room.createdAt(), true));
            } catch (Exception e) {
                log.debug("MongoDB unavailable while saving room {}, kept in memory: {}", code, e.getMessage());
            }
        }
        return room;
    }

    public Optional<Room> upgradePlan(String code, String newPlan, int requestedMinutes) {
        String normalized = normalize(code);
        return find(normalized).map(existing -> {
            String safePlan = normalizePlan(newPlan);
            int maxMin = maxMinutesForPlan(safePlan);
            int safeDuration = (requestedMinutes >= 5) ? Math.min(maxMin, requestedMinutes) : maxMin;
            Room updated = new Room(
                    existing.code(),
                    existing.language(),
                    existing.createdAt(),
                    existing.hostName(),
                    existing.password(),
                    safePlan,
                    safeDuration);
            rooms.put(normalized, updated);
            if (roomRepository != null) {
                try {
                    roomRepository.findById(normalized).ifPresent(doc -> {
                        doc.setPlan(safePlan);
                        doc.setDurationLimitMinutes(safeDuration);
                        roomRepository.save(doc);
                    });
                } catch (Exception e) {
                    log.debug("MongoDB unavailable while upgrading room {}: {}", normalized, e.getMessage());
                }
            }
            return updated;
        });
    }

    public List<Room> listActive() {
        return rooms.values().stream()
                .filter(r -> !r.isExpired())
                .sorted(Comparator.comparing(
                        (Room r) -> r.createdAt() != null ? r.createdAt() : Instant.EPOCH).reversed())
                .toList();
    }

    public boolean verifyPassword(String code, String providedPassword) {
        return find(code)
                .map(r -> {
                    if (!r.hasPassword()) return true;
                    String raw = providedPassword == null ? "" : providedPassword.trim();
                    return matchesPassword(raw, r.password());
                })
                .orElse(false);
    }

    public boolean tryEnterParticipant(String code, String clientId) {
        String normalized = normalize(code);
        if (clientId == null || clientId.isBlank()) return false;
        Set<String> set = roomParticipants.computeIfAbsent(normalized, k -> ConcurrentHashMap.newKeySet());
        synchronized (set) {
            if (set.contains(clientId)) return true;
            if (set.size() >= MAX_PARTICIPANTS) return false;
            set.add(clientId);
            return true;
        }
    }

    public void leaveParticipant(String code, String clientId) {
        String normalized = normalize(code);
        Set<String> set = roomParticipants.get(normalized);
        if (set != null && clientId != null) {
            set.remove(clientId);
        }
    }

    public int participantCount(String code) {
        Set<String> set = roomParticipants.get(normalize(code));
        return set == null ? 0 : set.size();
    }

    public String issueJoinToken(String code) {
        String normalized = normalize(code);
        byte[] bytes = new byte[18];
        random.nextBytes(bytes);
        String token = HexFormat.of().formatHex(bytes);
        roomTokens.computeIfAbsent(normalized, k -> ConcurrentHashMap.newKeySet()).add(token);
        return token;
    }

    public boolean isValidJoinToken(String code, String token) {
        if (token == null || token.isBlank()) return false;
        Set<String> set = roomTokens.get(normalize(code));
        return set != null && set.contains(token);
    }

    /** Cấp token chỉ đọc transcript tạm thời (15 phút) sau khi phòng đóng để màn hình ended.html tải được .txt. */
    public String issuePostMeetingReadToken(String code) {
        String normalized = normalize(code);
        byte[] bytes = new byte[18];
        random.nextBytes(bytes);
        String token = HexFormat.of().formatHex(bytes);
        endedTranscriptTokens.put(normalized, new ExpiringToken(token, System.currentTimeMillis() + POST_MEETING_READ_TTL_MS));
        return token;
    }

    public boolean isValidTranscriptReadToken(String code, String token) {
        if (isValidJoinToken(code, token)) return true;
        if (token == null || token.isBlank()) return false;
        String normalized = normalize(code);
        ExpiringToken entry = endedTranscriptTokens.get(normalized);
        if (entry == null) return false;
        if (entry.expiresAtMs() < System.currentTimeMillis()) {
            endedTranscriptTokens.remove(normalized);
            return false;
        }
        return MessageDigest.isEqual(
                entry.token().getBytes(StandardCharsets.UTF_8),
                token.getBytes(StandardCharsets.UTF_8));
    }

    @Scheduled(fixedRate = 300_000)
    public void evictExpiredState() {
        long now = System.currentTimeMillis();
        endedTranscriptTokens.entrySet().removeIf(e -> e.getValue().expiresAtMs() < now);
        rooms.entrySet().removeIf(e -> {
            if (e.getValue().isExpired()) {
                roomParticipants.remove(e.getKey());
                roomTokens.remove(e.getKey());
                return true;
            }
            return false;
        });
    }

    private String hashPasswordIfPresent(String password) {
        if (password == null || password.isBlank()) return "";
        String trimmed = password.trim();
        if (trimmed.startsWith("sha256$")) return trimmed;
        byte[] saltBytes = new byte[12];
        random.nextBytes(saltBytes);
        String salt = HexFormat.of().formatHex(saltBytes);
        return "sha256$" + salt + "$" + sha256Hex(salt + ":" + trimmed);
    }

    private static boolean matchesPassword(String raw, String stored) {
        if (stored == null || stored.isBlank()) return true;
        if (stored.startsWith("sha256$")) {
            String[] parts = stored.split("\\$");
            if (parts.length == 3) {
                String expected = sha256Hex(parts[1] + ":" + raw);
                return MessageDigest.isEqual(
                        expected.getBytes(StandardCharsets.UTF_8),
                        parts[2].getBytes(StandardCharsets.UTF_8));
            }
            return false;
        }
        return MessageDigest.isEqual(
                raw.getBytes(StandardCharsets.UTF_8),
                stored.getBytes(StandardCharsets.UTF_8));
    }

    private static String sha256Hex(String input) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(md.digest(input.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    public Optional<Room> find(String code) {
        String normalized = normalize(code);
        Room cached = rooms.get(normalized);
        if (cached != null) {
            return Optional.of(cached);
        }
        if (roomRepository != null) {
            try {
                return roomRepository.findById(normalized)
                        .filter(RoomDocument::isActive)
                        .map(doc -> {
                            Room room = doc.toRoom();
                            rooms.put(normalized, room);
                            return room;
                        });
            } catch (Exception e) {
                log.debug("MongoDB unavailable while finding room {}: {}", normalized, e.getMessage());
            }
        }
        return Optional.empty();
    }

    public Optional<Room> end(String code) {
        String normalized = normalize(code);
        Room removed = rooms.remove(normalized);
        roomParticipants.remove(normalized);
        roomTokens.remove(normalized);
        if (roomRepository != null) {
            try {
                roomRepository.findById(normalized).ifPresent(doc -> {
                    doc.setActive(false);
                    roomRepository.save(doc);
                });
            } catch (Exception e) {
                log.debug("MongoDB unavailable while ending room {}: {}", normalized, e.getMessage());
            }
        }
        return Optional.ofNullable(removed);
    }

    public static String normalize(String code) {
        if (code == null) return "";
        String clean = code.trim().toUpperCase().replaceAll("[^A-Z0-9]", "");
        if (clean.length() == 8) {
            return clean.substring(0, 4) + "-" + clean.substring(4);
        }
        return code.trim().toUpperCase();
    }

    private String randomCode() {
        StringBuilder sb = new StringBuilder(9);
        for (int i = 0; i < 8; i++) {
            if (i == 4) sb.append('-');
            sb.append(ALPHABET.charAt(random.nextInt(ALPHABET.length())));
        }
        return sb.toString();
    }
}
