package vn.jpvn.translate.web;

import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.List;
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
import vn.jpvn.translate.auth.UserAccountService;
import vn.jpvn.translate.chat.ChatbotService;
import vn.jpvn.translate.config.RateLimitService;
import vn.jpvn.translate.metrics.LatencyTracker;
import vn.jpvn.translate.room.RoomService;
import vn.jpvn.translate.subtitle.SubtitleEvent;
import vn.jpvn.translate.subtitle.SubtitlePipelineService;
import vn.jpvn.translate.transcript.TranscriptService;
import vn.jpvn.translate.translation.TranslationService;
import vn.jpvn.translate.video.DailyService;

@RestController
@RequestMapping("/api/rooms/{code}")
public class SubtitleApiController {

    private static final int MAX_GLOSSARY_CHARS = 4000;
    private static final int MAX_UTTERANCE_CHARS = 600;
    private static final long MAX_AUDIO_BYTES = 2L * 1024 * 1024;

    public record UtteranceRequest(
            String text,
            String speaker,
            String langHint,
            String targetLang,
            String tone,
            String glossary,
            boolean provisional,
            String utteranceId,
            List<TranslationService.MemoryExample> memory) {
        public UtteranceRequest(
                String text,
                String speaker,
                String langHint,
                String targetLang,
                String tone,
                String glossary,
                boolean provisional,
                String utteranceId) {
            this(text, speaker, langHint, targetLang, tone, glossary, provisional, utteranceId, List.of());
        }
    }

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
    private final UserAccountService accounts;

    public SubtitleApiController(
            RoomService rooms,
            SubtitlePipelineService pipeline,
            LatencyTracker latencyTracker,
            DailyService dailyService,
            TranscriptService transcriptService,
            ChatbotService chatbotService,
            RateLimitService rateLimit,
            UserAccountService accounts) {
        this.rooms = rooms;
        this.pipeline = pipeline;
        this.latencyTracker = latencyTracker;
        this.dailyService = dailyService;
        this.transcriptService = transcriptService;
        this.chatbotService = chatbotService;
        this.rateLimit = rateLimit;
        this.accounts = accounts;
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

    private boolean hasRoomToken(String normalized, String tokenParam, HttpServletRequest req) {
        String resolved = (tokenParam != null && !tokenParam.isBlank()) ? tokenParam : req.getHeader("X-Room-Token");
        return rooms.isValidJoinToken(normalized, resolved);
    }

    @PostMapping("/presence")
    public ResponseEntity<?> presence(@PathVariable String code, @RequestBody PresenceRequest req, HttpServletRequest httpReq) {
        String normalized = RoomService.normalize(code);
        var roomOpt = rooms.find(normalized);
        if (roomOpt.isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        String cid = (req != null && req.clientId() != null) ? req.clientId().trim() : "";
        if (cid.isBlank()) {
            return ResponseEntity.badRequest().body(Map.of("ok", false, "error", "Thiếu mã định danh clientId."));
        }
        if (req != null && req.leaving()) {
            if (!hasRoomToken(normalized, null, httpReq)) {
                return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                        .body(Map.of("ok", false, "error", "Cần xác thực phòng khi rời tham gia."));
            }
            rooms.leaveParticipant(normalized, cid);
            return ResponseEntity.ok(Map.of("ok", true, "participants", rooms.participantCount(normalized)));
        }
        if (roomOpt.get().isExpired()) {
            return ResponseEntity.status(HttpStatus.GONE)
                    .body(Map.of("ok", false, "expired", true, "error", "Phòng này đã hết thời lượng họp."));
        }
        if (roomOpt.get().hasPassword()) {
            var httpSession = httpReq.getSession(false);
            boolean verified = httpSession != null
                    && Boolean.TRUE.equals(httpSession.getAttribute("jpvn.verified." + normalized));
            if (!verified) {
                return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                        .body(Map.of("ok", false, "error", "Phòng có mật khẩu. Vui lòng nhập mật khẩu trước khi tham gia."));
            }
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
        String token = rooms.issueJoinToken(normalized);
        return ResponseEntity.ok(Map.of(
                "ok", true,
                "isFull", false,
                "participants", count,
                "maxParticipants", RoomService.MAX_PARTICIPANTS,
                "token", token
        ));
    }

    @PostMapping("/upgrade")
    public ResponseEntity<?> upgradePlan(
            @PathVariable String code,
            @RequestParam(required = false) String token,
            @RequestBody UpgradeRequest req,
            HttpServletRequest httpReq) {
        String normalized = RoomService.normalize(code);
        if (rooms.find(normalized).isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        if (!hasRoomToken(normalized, token, httpReq)) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(Map.of("ok", false, "error", "Cần xác thực người tham gia phòng để nâng cấp gói."));
        }
        var userOpt = accounts.findBySession(AuthController.readSessionCookie(httpReq));
        if (userOpt.isEmpty()) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(Map.of("ok", false, "requireLogin", true, "error", "Vui lòng đăng nhập tài khoản để nâng cấp gói phòng họp."));
        }
        // Luôn áp dụng đúng gói thực tế trên tài khoản người dùng, không tin plan gửi lên từ client
        String accountPlan = userOpt.get().plan();
        int requested = (req != null && req.durationLimitMinutes() != null)
                ? req.durationLimitMinutes()
                : RoomService.maxMinutesForPlan(accountPlan);
        return rooms.upgradePlan(normalized, accountPlan, requested)
                .<ResponseEntity<?>>map(r -> ResponseEntity.ok(Map.of(
                        "ok", true,
                        "plan", r.plan(),
                        "durationLimitMinutes", r.durationLimitMinutes()
                )))
                .orElseGet(() -> ResponseEntity.notFound().build());
    }

    @GetMapping("/daily")
    public ResponseEntity<?> dailySession(
            @PathVariable String code,
            @RequestParam(required = false) String token,
            HttpServletRequest httpReq) {
        String normalized = RoomService.normalize(code);
        var roomOpt = rooms.find(normalized);
        if (roomOpt.isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        if (roomOpt.get().isExpired()) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN)
                    .body(Map.of("enabled", false, "expired", true, "error", "Phòng đã hết thời lượng họp."));
        }
        if (!hasRoomToken(normalized, token, httpReq)) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(Map.of("enabled", false, "error", "Cần xác thực người tham gia phòng để gọi video Daily."));
        }
        return ResponseEntity.ok(dailyService.createSession(normalized));
    }

    @GetMapping("/metrics")
    public ResponseEntity<?> metrics(
            @PathVariable String code,
            @RequestParam(required = false) String token,
            HttpServletRequest httpReq) {
        String normalized = RoomService.normalize(code);
        if (rooms.find(normalized).isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        if (!hasRoomToken(normalized, token, httpReq)) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(Map.of("error", "Cần xác thực người tham gia phòng để xem thống kê độ trễ."));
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
            @RequestParam(required = false) String targetLang,
            @RequestParam(defaultValue = "polite") String tone,
            @RequestParam(defaultValue = "") String glossary,
            @RequestParam(required = false) String utteranceId,
            @RequestParam(required = false) String token,
            HttpServletRequest httpReq) throws IOException {
        if (!rateLimit.allow(httpReq.getRemoteAddr(), "audio", 60)) {
            return ResponseEntity.status(HttpStatus.TOO_MANY_REQUESTS)
                    .body(Map.of("error", "Bạn gửi audio quá nhanh, vui lòng thử lại sau ít giây."));
        }
        if (glossary != null && glossary.length() > MAX_GLOSSARY_CHARS) {
            return ResponseEntity.badRequest()
                    .body(Map.of("error", "Glossary quá dài (tối đa " + MAX_GLOSSARY_CHARS + " ký tự)."));
        }
        String normalized = RoomService.normalize(code);
        var roomOpt = rooms.find(normalized);
        if (roomOpt.isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        if (!hasRoomToken(normalized, token, httpReq)) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(Map.of("error", "Cần xác thực người tham gia phòng để gửi âm thanh."));
        }
        if (roomOpt.get().isExpired()) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN)
                    .body(Map.of("expired", true, "error", "Phòng đã hết thời lượng họp."));
        }
        if (audio == null || audio.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("error", "Đoạn audio rỗng"));
        }
        if (audio.getSize() > MAX_AUDIO_BYTES) {
            return ResponseEntity.status(HttpStatus.PAYLOAD_TOO_LARGE)
                    .body(Map.of("error", "Đoạn audio quá lớn (tối đa 2MB)."));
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

        UserAccountService.MemoryScope memScope = accounts.resolveMemoryForRequest(
                AuthController.readSessionCookie(httpReq), List.of());

        try {
            Optional<SubtitleEvent> result = pipeline.processAudioChunk(
                    normalized,
                    audio.getBytes(),
                    audio.getOriginalFilename(),
                    speaker,
                    langHint,
                    targetLang,
                    tone,
                    glossary,
                    utteranceId,
                    memScope.examples(),
                    memScope.fromServer());

            return result.<ResponseEntity<?>>map(ResponseEntity::ok)
                    .orElseGet(() -> ResponseEntity.ok(Map.of("status", "silence")));
        } catch (IOException e) {
            return ResponseEntity.ok(Map.of(
                    "receivedBytes", audio.getSize(),
                    "cloudAsrEnabled", pipeline.isCloudAsrEnabled(),
                    "fallbackToBrowserAsr", true,
                    "warning", "Whisper API tạm thời không khả dụng. Đã tự chuyển sang nhận dạng giọng nói trên trình duyệt."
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
        if (!hasRoomToken(normalized, null, httpReq)) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(Map.of("error", "Cần xác thực người tham gia phòng để gửi phụ đề."));
        }
        if (found.get().isExpired()) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of(
                    "expired", true,
                    "error", "Phòng đã hết thời lượng " + found.get().durationLimitMinutes() + " phút. Hãy nâng cấp gói để gia hạn."
            ));
        }
        if (request == null || request.text() == null || request.text().isBlank()) {
            return ResponseEntity.badRequest().body(Map.of("error", "Nội dung trống"));
        }
        if (request.text().trim().length() > MAX_UTTERANCE_CHARS) {
            return ResponseEntity.badRequest()
                    .body(Map.of("error", "Câu hội thoại quá dài (tối đa " + MAX_UTTERANCE_CHARS + " ký tự)."));
        }
        if (request.glossary() != null && request.glossary().length() > MAX_GLOSSARY_CHARS) {
            return ResponseEntity.badRequest()
                    .body(Map.of("error", "Glossary quá dài (tối đa " + MAX_GLOSSARY_CHARS + " ký tự)."));
        }
        UserAccountService.MemoryScope memScope = accounts.resolveMemoryForRequest(
                AuthController.readSessionCookie(httpReq), request.memory());
        Optional<SubtitleEvent> result = pipeline.processUtterance(
                normalized,
                request.text(),
                request.speaker(),
                request.langHint(),
                request.targetLang(),
                request.tone(),
                request.glossary(),
                request.provisional(),
                request.utteranceId(),
                memScope.examples(),
                memScope.fromServer());

        return result.<ResponseEntity<?>>map(ResponseEntity::ok)
                .orElseGet(() -> ResponseEntity.badRequest().body(Map.of("error", "Nội dung trống")));
    }

    /** F07: Lấy danh sách transcript song ngữ dạng JSON (yêu cầu token người tham gia) */
    @GetMapping("/transcript")
    public ResponseEntity<?> getTranscript(
            @PathVariable String code,
            @RequestParam(required = false) String token,
            HttpServletRequest req) {
        String normalized = RoomService.normalize(code);
        String resolved = (token != null && !token.isBlank()) ? token : req.getHeader("X-Room-Token");
        if (!rooms.isValidTranscriptReadToken(normalized, resolved)) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(Map.of("error", "Cần xác thực người tham gia phòng (token hợp lệ) để đọc bản ghi."));
        }
        return ResponseEntity.ok(Map.of(
                "roomCode", normalized,
                "entries", transcriptService.getEntries(normalized)
        ));
    }

    /** F07: Xuất bản ghi hội thoại song ngữ ra file .txt (hỗ trợ cả token phòng & token đọc sau khi kết thúc) */
    @GetMapping("/transcript.txt")
    public ResponseEntity<byte[]> exportTranscriptTxt(
            @PathVariable String code,
            @RequestParam(required = false) String token,
            HttpServletRequest req) {
        String normalized = RoomService.normalize(code);
        String resolved = (token != null && !token.isBlank()) ? token : req.getHeader("X-Room-Token");
        if (!rooms.isValidTranscriptReadToken(normalized, resolved)) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .contentType(new MediaType("text", "plain", StandardCharsets.UTF_8))
                    .body("401 Unauthorized: Cần xác thực người tham gia phòng để tải bản ghi.".getBytes(StandardCharsets.UTF_8));
        }
        String content = transcriptService.exportAsText(normalized);
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"transcript-" + normalized + ".txt\"")
                .contentType(new MediaType("text", "plain", StandardCharsets.UTF_8))
                .body(content.getBytes(StandardCharsets.UTF_8));
    }

    /** F07: Xuất phụ đề chuẩn SubRip (.srt) có xác thực token đồng bộ với Cloudflare Worker */
    @GetMapping("/transcript.srt")
    public ResponseEntity<byte[]> exportTranscriptSrt(
            @PathVariable String code,
            @RequestParam(required = false) String token,
            HttpServletRequest req) {
        return exportSubtitleFile(code, token, req, "srt");
    }

    /** F07: Xuất phụ đề chuẩn WebVTT (.vtt) có xác thực token đồng bộ với Cloudflare Worker */
    @GetMapping("/transcript.vtt")
    public ResponseEntity<byte[]> exportTranscriptVtt(
            @PathVariable String code,
            @RequestParam(required = false) String token,
            HttpServletRequest req) {
        return exportSubtitleFile(code, token, req, "vtt");
    }

    private ResponseEntity<byte[]> exportSubtitleFile(
            String code,
            String token,
            HttpServletRequest req,
            String format) {
        String normalized = RoomService.normalize(code);
        String resolved = (token != null && !token.isBlank()) ? token : req.getHeader("X-Room-Token");
        if (!rooms.isValidTranscriptReadToken(normalized, resolved)) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .contentType(new MediaType("text", "plain", StandardCharsets.UTF_8))
                    .body("401 Unauthorized: Cần xác thực người tham gia phòng để tải phụ đề.".getBytes(StandardCharsets.UTF_8));
        }
        boolean isVtt = "vtt".equalsIgnoreCase(format);
        String content = transcriptService.exportAsSubtitle(normalized, isVtt ? "vtt" : "srt");
        MediaType contentType = isVtt
                ? new MediaType("text", "vtt", StandardCharsets.UTF_8)
                : new MediaType("application", "x-subrip", StandardCharsets.UTF_8);
        String ext = isVtt ? "vtt" : "srt";
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"subtitles-" + normalized + "." + ext + "\"")
                .contentType(contentType)
                .body(content.getBytes(StandardCharsets.UTF_8));
    }

    /** F08: Chatbot hỏi đáp và giải thích song ngữ theo ngữ cảnh hội thoại (kèm hạn mức ngày theo IP/tài khoản) */
    @PostMapping("/chat")
    public ResponseEntity<ChatbotService.ChatResponse> askChatbot(
            @PathVariable String code,
            @RequestBody ChatRequest request,
            HttpServletRequest httpReq) {
        String normalized = RoomService.normalize(code);
        var roomOpt = rooms.find(normalized);
        if (roomOpt.isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        if (roomOpt.get().isExpired()) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).body(new ChatbotService.ChatResponse(
                    false,
                    "Phòng đã hết thời lượng họp nên trợ lý tạm dừng.",
                    "ミーティング時間が終了したため、アシスタントは停止しています。",
                    0,
                    0,
                    "time-limit",
                    "Hết thời lượng phòng"));
        }
        if (!hasRoomToken(normalized, null, httpReq)) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body(new ChatbotService.ChatResponse(
                    false,
                    "Cần xác thực người tham gia phòng để dùng trợ lý AI.",
                    "AIアシスタントを利用するにはルーム参加認証が必要です。",
                    0,
                    0,
                    "auth",
                    "Chưa xác thực phòng"));
        }
        var userOpt = accounts.findBySession(AuthController.readSessionCookie(httpReq));
        String identity = userOpt.map(u -> "user:" + u.email()).orElse("ip:" + httpReq.getRemoteAddr());
        int dailyLimit = userOpt.isPresent() ? 100 : 40;
        if (!rateLimit.allowDaily(identity, "chat", dailyLimit)) {
            return ResponseEntity.status(HttpStatus.TOO_MANY_REQUESTS).body(new ChatbotService.ChatResponse(
                    false,
                    "Bạn đã dùng hết hạn mức " + dailyLimit + " lượt trợ lý AI trong ngày hôm nay.",
                    "本日のAIアシスタント利用上限（" + dailyLimit + "回）に達しました。",
                    dailyLimit,
                    0,
                    "daily-quota",
                    "Đã đạt giới hạn ngày"));
        }
        ChatbotService.ChatResponse reply = chatbotService.ask(
                normalized,
                request != null ? request.question() : "",
                request != null ? request.focusSentence() : "");
        return ResponseEntity.ok(reply);
    }

    /** F16: Tạo biên bản cuộc họp AI từ bản ghi hội thoại (yêu cầu token phòng) */
    @PostMapping("/summary")
    public ResponseEntity<?> summarizeMeeting(
            @PathVariable String code,
            @RequestParam(required = false) String token,
            HttpServletRequest req) {
        String normalized = RoomService.normalize(code);
        String resolved = (token != null && !token.isBlank()) ? token : req.getHeader("X-Room-Token");
        if (!rooms.isValidJoinToken(normalized, resolved)) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(Map.of("error", "Cần xác thực người tham gia phòng để tạo biên bản AI."));
        }
        var entries = transcriptService.getEntries(normalized);
        String title = "Biên bản cuộc họp phòng " + normalized;
        StringBuilder summary = new StringBuilder();
        if (entries.isEmpty()) {
            summary.append("Chưa có câu hội thoại nào được chốt trong phòng này.");
        } else {
            summary.append("Tổng cộng ").append(entries.size()).append(" câu hội thoại đã được ghi nhận:\n");
            entries.stream().limit(8).forEach(e ->
                    summary.append("- ").append(e.speaker()).append(": ").append(e.originalText())
                            .append(" (").append(e.translatedText()).append(")\n"));
        }
        String markdown = "# " + title + "\n\n## Tóm tắt nội dung\n" + summary + "\n";
        return ResponseEntity.ok(Map.of(
                "title", title,
                "summaryVi", summary.toString().trim(),
                "decisions", java.util.List.of(),
                "actionItems", java.util.List.of(),
                "markdown", markdown,
                "provider", "spring-summary"
        ));
    }
}
