package vn.jpvn.translate.transcript;

import java.util.List;
import org.springframework.data.mongodb.repository.MongoRepository;

public interface TranscriptRepository extends MongoRepository<TranscriptDocument, String> {
    List<TranscriptDocument> findByRoomCodeOrderByRecordedAtAsc(String roomCode);
    void deleteByRoomCode(String roomCode);
}
