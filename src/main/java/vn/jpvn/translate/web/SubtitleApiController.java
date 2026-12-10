package vn.jpvn.translate.web;

import java.io.IOException;
import java.util.Map;
import java.util.Optional;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import vn.jpvn.translate.metrics.LatencyTracker;
import vn.jpvn.translate.room.RoomService;
import vn.jpvn.translate.subtitle.SubtitleEvent;
import vn.jpvn.translate.subtitle.SubtitlePipelineService;
import vn.jpvn.translate.video.DailyService;

@RestController
@RequestMapping("/api/rooms/{code}")
public class SubtitleApiController {

    public record UtteranceRequest(
            String text,
            String speaker,
            String langHint,
            boolean provisional,
            String utteranceId) {}

    private final RoomService rooms;
    private final SubtitlePipelineService pipeline;
    private final LatencyTracker latencyTracker;
    private final DailyService dailyService;

    public SubtitleApiController(
            RoomService rooms,
            SubtitlePipelineService pipeline,
            LatencyTracker latencyTracker,
            DailyService dailyService) {
        this.rooms = rooms;
        this.pipeline = pipeline;
        this.latencyTracker = latencyTracker;
        this.dailyService = dailyService;
    }

    @GetMapping("/status")
    public ResponseEntity<Map<String, Object>> status(@PathVariable String code) {
        String normalized = RoomService.normalize(code);
        if (rooms.find(normalized).isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        return ResponseEntity.ok(Map.of(
                "roomCode", normalized,
                "cloudAsrEnabled", pipeline.isCloudAsrEnabled(),
                "dailyEnabled", dailyService.isEnabled(),
                "metrics", latencyTracker.getMetrics(normalized)
        ));
    }

    @GetMapping("/daily")
    public ResponseEntity<DailyService.DailySession> dailySession(@PathVariable String code) {
        String normalized = RoomService.normalize(code);
        if (rooms.find(normalized).isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        return ResponseEntity.ok(dailyService.createSession(normalized));
    }

    @GetMapping("/metrics")
    public ResponseEntity<LatencyTracker.RoomMetrics> metrics(@PathVariable String code) {
        String normalized = RoomService.normalize(code);
        if (rooms.find(normalized).isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        return ResponseEntity.ok(latencyTracker.getMetrics(normalized));
    }

    /** Nhận đoạn audio 3-5 giây từ micro trình duyệt (F01/T03/T04). */
    @PostMapping("/audio")
    public ResponseEntity<?> uploadAudioChunk(
            @PathVariable String code,
            @RequestParam("audio") MultipartFile audio,
            @RequestParam(defaultValue = "Bạn") String speaker,
            @RequestParam(defaultValue = "vi") String langHint,
            @RequestParam(required = false) String utteranceId) throws IOException {
        String normalized = RoomService.normalize(code);
        if (rooms.find(normalized).isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        if (audio == null || audio.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("error", "Đoạn audio rỗng"));
        }

        if (!pipeline.isCloudAsrEnabled()) {
            return ResponseEntity.ok(Map.of(
                    "receivedBytes", audio.getSize(),
                    "cloudAsrEnabled", false,
                    "fallbackToBrowserAsr", true,
                    "message", "Backend đã nhận đoạn audio (" + audio.getSize()
                            + " bytes). Đang dùng nhận dạng giọng nói trực tiếp trên trình duyệt."
            ));
        }

        try {
            Optional<SubtitleEvent> result = pipeline.processAudioChunk(
                    normalized,
                    audio.getBytes(),
                    audio.getOriginalFilename(),
                    speaker,
                    langHint,
                    utteranceId);

            return result.<ResponseEntity<?>>map(ResponseEntity::ok)
                    .orElseGet(() -> ResponseEntity.ok(Map.of("status", "silence")));
        } catch (IOException e) {
            return ResponseEntity.ok(Map.of(
                    "receivedBytes", audio.getSize(),
                    "cloudAsrEnabled", pipeline.isCloudAsrEnabled(),
                    "fallbackToBrowserAsr", true,
                    "warning", "Whisper API không khả dụng (" + e.getMessage() + "). Đã tự chuyển sang nhận dạng giọng nói trên trình duyệt."
            ));
        }
    }

    /** Nhận câu nói (từ Web Speech API hoặc gõ nhanh để test dịch 2 chiều + WebSocket). */
    @PostMapping("/utterance")
    public ResponseEntity<?> submitUtterance(
            @PathVariable String code,
            @RequestBody UtteranceRequest request) {
        String normalized = RoomService.normalize(code);
        if (rooms.find(normalized).isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        Optional<SubtitleEvent> result = pipeline.processUtterance(
                normalized,
                request.text(),
                request.speaker(),
                request.langHint(),
                request.provisional(),
                request.utteranceId());

        return result.<ResponseEntity<?>>map(ResponseEntity::ok)
                .orElseGet(() -> ResponseEntity.badRequest().body(Map.of("error", "Nội dung trống")));
    }
}
