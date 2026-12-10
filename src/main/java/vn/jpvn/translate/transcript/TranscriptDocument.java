package vn.jpvn.translate.transcript;

import java.time.Instant;
import org.springframework.data.annotation.Id;
import org.springframework.data.mongodb.core.index.Indexed;
import org.springframework.data.mongodb.core.mapping.Document;

@Document(collection = "transcripts")
public class TranscriptDocument {

    @Id
    private String id;
    @Indexed
    private String roomCode;
    private String utteranceId;
    private String time;
    private String speaker;
    private String sourceLang;
    private String targetLang;
    private String originalText;
    private String translatedText;
    private Instant recordedAt;

    public TranscriptDocument() {}

    public TranscriptDocument(String roomCode, TranscriptService.Entry entry) {
        this.id = roomCode + ":" + entry.utteranceId();
        this.roomCode = roomCode;
        this.utteranceId = entry.utteranceId();
        this.time = entry.time();
        this.speaker = entry.speaker();
        this.sourceLang = entry.sourceLang();
        this.targetLang = entry.targetLang();
        this.originalText = entry.originalText();
        this.translatedText = entry.translatedText();
        this.recordedAt = entry.recordedAt();
    }

    public TranscriptService.Entry toEntry() {
        return new TranscriptService.Entry(
                utteranceId, time, speaker, sourceLang, targetLang, originalText, translatedText, recordedAt);
    }

    public String getId() { return id; }
    public String getRoomCode() { return roomCode; }
    public String getUtteranceId() { return utteranceId; }
    public Instant getRecordedAt() { return recordedAt; }
}
