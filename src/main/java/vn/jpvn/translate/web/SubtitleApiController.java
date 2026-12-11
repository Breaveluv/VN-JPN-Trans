package vn.jpvn.translate.web;

import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.Optional;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import vn.jpvn.translate.chat.ChatbotService;
import vn.jpvn.translate.config.RateLimitService;
import vn.jpvn.translate.metrics.LatencyTracker;
import vn.jpvn.translate.room.RoomService;
import vn.jpvn.translate.subtitle.SubtitleEvent;
import vn.jpvn.translate.subtitle.SubtitlePipelineService;
import vn.jpvn.translate.transcript.TranscriptService;
import vn.jpvn.translate.video.DailyService;

@RestController
@RequestMapping("/api/rooms/{code}")
public class SubtitleApiController {

    public record UtteranceRequest(
            String text,
            String speaker,
            String langHint,
            String targetLang,
            boolean provisional,
            String utteranceId) {}

    public record PresenceRequest(String clientId, boolean leaving) {}

    public record ChatRequest(String question, String focusSentence) {}

    public record UpgradeRequest(String plan, Integer durationLimitMinutes) {}

    private final RoomService rooms;
    private final SubtitlePipelineService pipeline;
    private final LatencyTracker latencyTracker;
    private final DailyService dailyService;
    private final TranscriptService transcriptService;
    private final ChatbotService chatbotService;
    private final RateLimitService rateLimit;

    public SubtitleApiController(
            RoomService rooms,
            SubtitlePipelineService pipeline,
            LatencyTracker latencyTracker,
            DailyService dailyService,
            TranscriptService transcriptService,
            ChatbotService chatbotService,
            RateLimitService rateLimit) {
        this.rooms = rooms;
        this.pipeline = pipeline;
        this.latencyTracker = latencyTracker;
        this.dailyService = dailyService;
        this.transcriptService = transcriptService;
        this.chatbotService = chatbotService;
        this.rateLimit = rateLimit;
    }

    @GetMapping("/status")
    public ResponseEntity<Map<String, Object>> status(@PathVariable String code) {
        String normalized = RoomService.normalize(code);
        var opt = rooms.find(normalized);
        if (opt.isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        var room = opt.get();
        int count = rooms.participantCount(normalized);
        return ResponseEntity.ok(Map.ofEntries(
                Map.entry("roomCode", normalized),
                Map.entry("hostName", room.hostName()),
                Map.entry("plan", room.plan()),
                Map.entry("durationLimitMinutes", room.durationLimitMinutes()),
                Map.entry("expired", room.isExpired()),
                Map.entry("participants", count),
                Map.entry("maxParticipants", RoomService.MAX_PARTICIPANTS),
                Map.entry("isFull", count >= RoomService.MAX_PARTICIPANTS),
                Map.entry("createdAt", room.createdAt().toEpochMilli()),
                Map.entry("cloudAsrEnabled", pipeline.isCloudAsrEnabled()),
                Map.entry("dailyEnabled", dailyService.isEnabled()),
                Map.entry("metrics", latencyTracker.getMetrics(normalized))
        ));
    }

    @PostMapping("/presence")
    public ResponseEntity<?> presence(@PathVariable String code, @RequestBody PresenceRequest req) {
        String normalized = RoomService.normalize(code);
        if (rooms.find(normalized).isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        String cid = req != null ? req.clientId() : "";
        if (req != null && req.leaving()) {
            rooms.leaveParticipant(normalized, cid);
            return ResponseEntity.ok(Map.of("ok", true, "participants", rooms.participantCount(normalized)));
        }
        boolean entered = rooms.tryEnterParticipant(normalized, cid);
        int count = rooms.participantCount(normalized);
        if (!entered) {
            return ResponseEntity.status(HttpStatus.CONFLICT).body(Map.of(
                    "ok", false,
                    "isFull", true,
                    "participants", count,
                    "maxParticipants", RoomService.MAX_PARTICIPANTS,
                    "error", "Phòng này đã đủ tối đa " + RoomService.MAX_PARTICIPANTS + " người tham gia."
            ));
        }
        return ResponseEntity.ok(Map.of("ok", true, "isFull", false, "participants", count, "maxParticipants", RoomService.MAX_PARTICIPANTS));
    }

    @PostMapping("/upgrade")
    public ResponseEntity<?> upgradePlan(@PathVariable String code, @RequestBody UpgradeRequest req) {
        String normalized = RoomService.normalize(code);
        int requested = (req != null && req.durationLimitMinutes() != null) ? req.durationLimitMinutes() : 60;
        String newPlan = (req != null && req.plan() != null) ? req.plan() : "pro";
        return rooms.upgradePlan(normalized, newPlan, requested)
                .<ResponseEntity<?>>map(r -> ResponseEntity.ok(Map.of(
                        "ok", true,
                        "plan", r.plan(),
                        "durationLimitMinutes", r.durationLimitMinutes()
                )))
                .orElseGet(() -> ResponseEntity.notFound().build());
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
            @RequestBody UtteranceRequest request,
            HttpServletRequest httpReq) {
        if (!rateLimit.allow(httpReq.getRemoteAddr(), "utterance", 150)) {
            return ResponseEntity.status(HttpStatus.TOO_MANY_REQUESTS)
                    .body(Map.of("error", "Bạn gửi quá nhanh, vui lòng chậm lại."));
        }
        String normalized = RoomService.normalize(code);
        var found = rooms.find(normalized);
        if (found.isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        if (found.get().isExpired()) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of(
                    "expired", true,
                    "error", "Phòng đã hết thời lượng " + found.get().durationLimitMinutes() + " phút. Hãy nâng cấp gói để gia hạn."
            ));
        }
        Optional<SubtitleEvent> result = pipeline.processUtterance(
                normalized,
                request.text(),
                request.speaker(),
                request.langHint(),
                request.targetLang(),
                request.provisional(),
                request.utteranceId());

        return result.<ResponseEntity<?>>map(ResponseEntity::ok)
                .orElseGet(() -> ResponseEntity.badRequest().body(Map.of("error", "Nội dung trống")));
    }

    /** F07: Lấy danh sách transcript song ngữ dạng JSON */
    @GetMapping("/transcript")
    public ResponseEntity<?> getTranscript(@PathVariable String code) {
        String normalized = RoomService.normalize(code);
        return ResponseEntity.ok(Map.of(
                "roomCode", normalized,
                "entries", transcriptService.getEntries(normalized)
        ));
    }

    /** F07: Xuất bản ghi hội thoại song ngữ ra file .txt */
    @GetMapping("/transcript.txt")
    public ResponseEntity<byte[]> exportTranscriptTxt(@PathVariable String code) {
        String normalized = RoomService.normalize(code);
        String content = transcriptService.exportAsText(normalized);
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"transcript-" + normalized + ".txt\"")
                .contentType(new MediaType("text", "plain", StandardCharsets.UTF_8))
                .body(content.getBytes(StandardCharsets.UTF_8));
    }

    /** F08: Chatbot hỏi đáp và giải thích song ngữ theo ngữ cảnh hội thoại */
    @PostMapping("/chat")
    public ResponseEntity<ChatbotService.ChatResponse> askChatbot(
            @PathVariable String code,
            @RequestBody ChatRequest request) {
        String normalized = RoomService.normalize(code);
        if (rooms.find(normalized).isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        ChatbotService.ChatResponse reply = chatbotService.ask(
                normalized,
                request != null ? request.question() : "",
                request != null ? request.focusSentence() : "");
        return ResponseEntity.ok(reply);
    }
}
