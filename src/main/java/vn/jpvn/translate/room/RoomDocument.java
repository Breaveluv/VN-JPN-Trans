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
    private String plan;
    private int durationLimitMinutes;
    private Instant createdAt;
    private boolean active;

    public RoomDocument() {}

    public RoomDocument(String code, String language, String hostName, String password, String plan, int durationLimitMinutes, Instant createdAt, boolean active) {
        this.code = code;
        this.language = language;
        this.hostName = hostName;
        this.password = password;
        this.plan = plan;
        this.durationLimitMinutes = durationLimitMinutes;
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
    public String getPlan() { return plan; }
    public void setPlan(String plan) { this.plan = plan; }
    public int getDurationLimitMinutes() { return durationLimitMinutes; }
    public void setDurationLimitMinutes(int durationLimitMinutes) { this.durationLimitMinutes = durationLimitMinutes; }
    public Instant getCreatedAt() { return createdAt; }
    public void setCreatedAt(Instant createdAt) { this.createdAt = createdAt; }
    public boolean isActive() { return active; }
    public void setActive(boolean active) { this.active = active; }

    public Room toRoom() {
        String p = (plan == null || plan.isBlank()) ? "free" : plan;
        int lim = durationLimitMinutes > 0 ? durationLimitMinutes : 15;
        return new Room(code, language, createdAt,
                hostName != null ? hostName : "Chủ phòng",
                password != null ? password : "",
                p, lim);
    }
}
