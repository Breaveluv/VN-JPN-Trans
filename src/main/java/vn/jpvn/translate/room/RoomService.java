package vn.jpvn.translate.room;

import java.security.SecureRandom;
import java.time.Instant;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.stereotype.Service;

@Service
public class RoomService {

    // Bỏ các ký tự dễ nhầm như 0/O, 1/I
    private static final String ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    private final SecureRandom random = new SecureRandom();
    private final Map<String, Room> rooms = new ConcurrentHashMap<>();

    public Room create(String language) {
        String code;
        do {
            code = randomCode();
        } while (rooms.containsKey(code));
        Room room = new Room(code, language, Instant.now());
        rooms.put(code, room);
        return room;
    }

    public Optional<Room> find(String code) {
        return Optional.ofNullable(rooms.get(normalize(code)));
    }

    public Optional<Room> end(String code) {
        return Optional.ofNullable(rooms.remove(normalize(code)));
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
