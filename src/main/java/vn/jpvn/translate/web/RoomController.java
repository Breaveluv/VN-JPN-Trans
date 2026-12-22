package vn.jpvn.translate.web;

import jakarta.servlet.http.HttpServletRequest;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.servlet.mvc.support.RedirectAttributes;
import vn.jpvn.translate.auth.UserAccountService;
import vn.jpvn.translate.chat.ChatbotService;
import vn.jpvn.translate.metrics.LatencyTracker;
import vn.jpvn.translate.room.Room;
import vn.jpvn.translate.room.RoomService;
import vn.jpvn.translate.speech.LanguageDetector;
import vn.jpvn.translate.transcript.TranscriptService;
import vn.jpvn.translate.video.DailyService;

@Controller
public class RoomController {

    private static final List<String> LANGUAGES = List.of(
            "Tiếng Việt", "日本語", "English", "한국어", "中文");

    private final RoomService rooms;
    private final LatencyTracker latencyTracker;
    private final DailyService dailyService;
    private final TranscriptService transcriptService;
    private final ChatbotService chatbotService;
    private final UserAccountService accounts;

    public RoomController(
            RoomService rooms,
            LatencyTracker latencyTracker,
            DailyService dailyService,
            TranscriptService transcriptService,
            ChatbotService chatbotService,
            UserAccountService accounts) {
        this.rooms = rooms;
        this.latencyTracker = latencyTracker;
        this.dailyService = dailyService;
        this.transcriptService = transcriptService;
        this.chatbotService = chatbotService;
        this.accounts = accounts;
    }

    @GetMapping("/")
    public String root() {
        return "redirect:/join";
    }

    /** Màn hình 1: vào phòng + danh sách phòng đang mở */
    @GetMapping("/join")
    public String joinPage(Model model) {
        model.addAttribute("languages", LANGUAGES);
        model.addAttribute("activeRooms", rooms.listActive());
        return "join";
    }

    @PostMapping("/rooms")
    public String create(
            @RequestParam(defaultValue = "Tiếng Việt") String language,
            @RequestParam(defaultValue = "Chủ phòng") String name,
            @RequestParam(defaultValue = "") String password,
            @RequestParam(defaultValue = "free") String plan,
            @RequestParam(defaultValue = "15") int durationLimitMinutes,
            HttpServletRequest req) {
        String sessionToken = AuthController.readSessionCookie(req);
        String effectivePlan = accounts.findBySession(sessionToken)
                .map(UserAccountService.UserProfile::plan)
                .orElse("free");
        Room room = rooms.create(language, name, password, effectivePlan, durationLimitMinutes);
        var session = req.getSession(true);
        session.setAttribute("jpvn.host." + room.code(), Boolean.TRUE);
        if (room.hasPassword()) {
            session.setAttribute("jpvn.verified." + room.code(), Boolean.TRUE);
        }
        return "redirect:/rooms/" + room.code() + "?host=1";
    }

    @PostMapping("/rooms/join")
    public String joinByCode(
            @RequestParam String code,
            @RequestParam(defaultValue = "") String password,
            HttpServletRequest req,
            RedirectAttributes redirectAttributes) {
        String normalized = RoomService.normalize(code);
        var found = rooms.find(normalized);
        if (found.isEmpty()) {
            redirectAttributes.addFlashAttribute("joinError", "Không tìm thấy phòng " + normalized + ".");
            return "redirect:/join";
        }
        if (found.get().isExpired()) {
            redirectAttributes.addFlashAttribute("joinError", "Phòng " + normalized + " đã hết thời lượng họp.");
            return "redirect:/join";
        }
        if (rooms.participantCount(normalized) >= RoomService.MAX_PARTICIPANTS) {
            redirectAttributes.addFlashAttribute("joinError", "Phòng " + normalized + " đã đủ tối đa 2/2 người tham gia.");
            return "redirect:/join";
        }
        if (!rooms.verifyPassword(normalized, password)) {
            redirectAttributes.addFlashAttribute("joinError", "Phòng " + normalized + " có mật khẩu hoặc mật khẩu không đúng.");
            redirectAttributes.addFlashAttribute("prefillCode", normalized);
            return "redirect:/join";
        }
        if (found.get().hasPassword()) {
            req.getSession(true).setAttribute("jpvn.verified." + normalized, Boolean.TRUE);
        }
        return "redirect:/rooms/" + normalized;
    }

    /** Màn hình 2: phòng họp. Mã không tồn tại thì hiện thông báo lỗi; phòng có mật khẩu buộc phải xác thực trước. */
    @GetMapping("/rooms/{code}")
    public String room(@PathVariable String code, HttpServletRequest req, RedirectAttributes redirectAttributes, Model model) {
        return rooms.find(code)
                .map(room -> {
                    if (room.isExpired()) {
                        redirectAttributes.addFlashAttribute("joinError", "Phòng " + room.code() + " đã hết thời lượng họp.");
                        return "redirect:/join";
                    }
                    if (room.hasPassword()) {
                        var httpSession = req.getSession(false);
                        boolean verified = httpSession != null
                                && Boolean.TRUE.equals(httpSession.getAttribute("jpvn.verified." + room.code()));
                        if (!verified) {
                            redirectAttributes.addFlashAttribute("joinError", "Phòng " + room.code() + " có mật khẩu. Vui lòng nhập mật khẩu để tham gia.");
                            redirectAttributes.addFlashAttribute("prefillCode", room.code());
                            return "redirect:/join";
                        }
                    }
                    String selfLangCode = LanguageDetector.normalize(room.language());
                    String partnerLangCode = LanguageDetector.opposite(selfLangCode);
                    boolean isJapanese = "ja".equals(selfLangCode);
                    model.addAttribute("room", room);
                    model.addAttribute("selfLang", LanguageDetector.displayName(selfLangCode));
                    model.addAttribute("partnerLang", LanguageDetector.displayName(partnerLangCode));
                    model.addAttribute("selfLangCode", selfLangCode);
                    model.addAttribute("targetLangCode", partnerLangCode);
                    model.addAttribute("selfIsJp", isJapanese);
                    return "room";
                })
                .orElseGet(() -> {
                    model.addAttribute("code", RoomService.normalize(code));
                    return "room-not-found";
                });
    }

    @PostMapping("/rooms/{code}/leave")
    public String leave(@PathVariable String code, HttpServletRequest req, RedirectAttributes redirectAttributes) {
        String normalized = RoomService.normalize(code);
        var httpSession = req.getSession(false);
        boolean isHostSession = httpSession != null
                && Boolean.TRUE.equals(httpSession.getAttribute("jpvn.host." + normalized));
        boolean isVerifiedSession = httpSession != null
                && Boolean.TRUE.equals(httpSession.getAttribute("jpvn.verified." + normalized));

        var found = rooms.find(normalized);
        if (found.isEmpty()) {
            return "redirect:/join";
        }
        // Chỉ chủ phòng (hoặc người cuối cùng trong phòng không còn ai) mới được đóng phòng hoàn toàn
        boolean canEndRoom = isHostSession || (!found.get().hasPassword() && rooms.participantCount(normalized) <= 1);
        if (!canEndRoom) {
            if (isVerifiedSession || !found.get().hasPassword()) {
                String readToken = rooms.issuePostMeetingReadToken(normalized);
                redirectAttributes.addFlashAttribute("endedToken", readToken);
                return "redirect:/rooms/" + normalized + "/ended";
            }
            return "redirect:/join";
        }

        rooms.end(normalized).ifPresent(room -> {
            long seconds = Math.max(1, Duration.between(room.createdAt(), Instant.now()).toSeconds());
            redirectAttributes.addFlashAttribute("durationText", formatDuration(seconds));
            redirectAttributes.addFlashAttribute("language", room.language());
        });
        String readToken = rooms.issuePostMeetingReadToken(normalized);
        redirectAttributes.addFlashAttribute("endedToken", readToken);
        latencyTracker.clear(normalized);
        dailyService.removeRoomCache(normalized);
        chatbotService.clear(normalized);
        return "redirect:/rooms/" + normalized + "/ended";
    }

    /** Màn hình 3: kết thúc phòng */
    @GetMapping("/rooms/{code}/ended")
    public String ended(@PathVariable String code, Model model) {
        String normalized = RoomService.normalize(code);
        model.addAttribute("code", normalized);
        model.addAttribute("transcriptCount", transcriptService.getEntries(normalized).size());
        if (!model.containsAttribute("durationText")) {
            model.addAttribute("durationText", "—");
        }
        return "ended";
    }

    /** Màn hình 4: mất kết nối và kết nối lại */
    @GetMapping("/rooms/{code}/reconnect")
    public String reconnect(@PathVariable String code, @RequestParam(defaultValue = "2") int attempt, Model model) {
        int clamped = Math.max(1, Math.min(attempt, 3));
        model.addAttribute("code", RoomService.normalize(code));
        model.addAttribute("attempt", clamped);
        model.addAttribute("maxAttempts", 3);
        return "reconnect";
    }

    private static String formatDuration(long totalSeconds) {
        long mins = totalSeconds / 60;
        long secs = totalSeconds % 60;
        if (mins == 0) {
            return secs + " giây";
        }
        return mins + " phút " + secs + " giây";
    }
}
