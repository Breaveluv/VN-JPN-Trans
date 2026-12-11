package vn.jpvn.translate.room;

import java.security.SecureRandom;
import java.time.Instant;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

@Service
public class RoomService {

    private static final Logger log = LoggerFactory.getLogger(RoomService.class);
    // Bỏ các ký tự dễ nhầm như 0/O, 1/I
    private static final String ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

    private final SecureRandom random = new SecureRandom();
    private final Map<String, Room> rooms = new ConcurrentHashMap<>();
    private final RoomRepository roomRepository;

    public RoomService() {
        this.roomRepository = null;
    }

    @Autowired
    public RoomService(@Autowired(required = false) RoomRepository roomRepository) {
        this.roomRepository = roomRepository;
    }

    public Room create(String language) {
        return create(language, "Chủ phòng", "");
    }

    public Room create(String language, String hostName, String password) {
        String code;
        do {
            code = randomCode();
        } while (rooms.containsKey(code));
        String safeHost = (hostName == null || hostName.isBlank()) ? "Chủ phòng" : hostName.trim();
        String safePwd = password == null ? "" : password.trim();
        Room room = new Room(code, language, Instant.now(), safeHost, safePwd);
        rooms.put(code, room);
        if (roomRepository != null) {
            try {
                roomRepository.save(new RoomDocument(room.code(), room.language(), safeHost, safePwd, room.createdAt(), true));
            } catch (Exception e) {
                log.debug("MongoDB unavailable while saving room {}, kept in memory: {}", code, e.getMessage());
            }
        }
        return room;
    }

    public List<Room> listActive() {
        return rooms.values().stream()
                .sorted(Comparator.comparing(Room::createdAt).reversed())
                .toList();
    }

    public boolean verifyPassword(String code, String providedPassword) {
        return find(code)
                .map(r -> !r.hasPassword() || r.password().equals(providedPassword == null ? "" : providedPassword.trim()))
                .orElse(false);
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
