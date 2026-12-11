package vn.jpvn.translate.room;

import java.time.Instant;
import org.springframework.data.annotation.Id;
import org.springframework.data.mongodb.core.mapping.Document;

@Document(collection = "rooms")
public class RoomDocument {

    @Id
    private String code;
    private String language;
    private String hostName;
    private String password;
    private Instant createdAt;
    private boolean active;

    public RoomDocument() {}

    public RoomDocument(String code, String language, String hostName, String password, Instant createdAt, boolean active) {
        this.code = code;
        this.language = language;
        this.hostName = hostName;
        this.password = password;
        this.createdAt = createdAt;
        this.active = active;
    }

    public String getCode() { return code; }
    public void setCode(String code) { this.code = code; }
    public String getLanguage() { return language; }
    public void setLanguage(String language) { this.language = language; }
    public String getHostName() { return hostName; }
    public void setHostName(String hostName) { this.hostName = hostName; }
    public String getPassword() { return password; }
    public void setPassword(String password) { this.password = password; }
    public Instant getCreatedAt() { return createdAt; }
    public void setCreatedAt(Instant createdAt) { this.createdAt = createdAt; }
    public boolean isActive() { return active; }
    public void setActive(boolean active) { this.active = active; }

    public Room toRoom() {
        return new Room(code, language, createdAt,
                hostName != null ? hostName : "Chủ phòng",
                password != null ? password : "");
    }
}
