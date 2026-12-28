package vn.jpvn.translate;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import jakarta.servlet.http.Cookie;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.messaging.Message;
import org.springframework.messaging.MessageChannel;
import org.springframework.messaging.MessagingException;
import org.springframework.messaging.simp.config.ChannelRegistration;
import org.springframework.messaging.simp.stomp.StompCommand;
import org.springframework.messaging.simp.stomp.StompHeaderAccessor;
import org.springframework.messaging.support.ChannelInterceptor;
import org.springframework.messaging.support.MessageBuilder;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import vn.jpvn.translate.auth.UserAccountService;
import vn.jpvn.translate.chat.ChatbotService;
import vn.jpvn.translate.config.JpVnProperties;
import vn.jpvn.translate.config.RateLimitService;
import vn.jpvn.translate.config.WebSocketConfig;
import vn.jpvn.translate.document.DocumentTranslationService;
import vn.jpvn.translate.metrics.LatencyTracker;
import vn.jpvn.translate.room.Room;
import vn.jpvn.translate.room.RoomService;
import vn.jpvn.translate.transcript.TranscriptService;
import vn.jpvn.translate.translation.TranslationService;
import vn.jpvn.translate.video.DailyService;
import vn.jpvn.translate.web.AuthController;
import vn.jpvn.translate.web.DocumentController;
import vn.jpvn.translate.web.RoomController;
import vn.jpvn.translate.web.SubtitleApiController;

class WebSocketAndControllerSecurityTest {

    private static class CapturingChannelRegistration extends ChannelRegistration {
        private final List<ChannelInterceptor> captured = new ArrayList<>();

        @Override
        public ChannelRegistration interceptors(ChannelInterceptor... interceptors) {
            for (ChannelInterceptor i : interceptors) {
                captured.add(i);
            }
            return super.interceptors(interceptors);
        }

        ChannelInterceptor first() {
            return captured.get(0);
        }
    }

    private static Message<byte[]> stompMessage(
            StompCommand cmd, String dest, String tokenHeader, Map<String, Object> sessionAttrs) {
        StompHeaderAccessor accessor = StompHeaderAccessor.create(cmd);
        if (dest != null) accessor.setDestination(dest);
        if (tokenHeader != null) accessor.addNativeHeader("X-Room-Token", tokenHeader);
        if (sessionAttrs != null) accessor.setSessionAttributes(sessionAttrs);
        return MessageBuilder.createMessage(new byte[0], accessor.getMessageHeaders());
    }

    @Test
    void stompInterceptorEnforcesRoomTokenAndBlocksClientSendToTopic() {
        RoomService rooms = new RoomService();
        Room room = rooms.create("Tiếng Việt", "Host", "", "free", 15);
        String validToken = rooms.issueJoinToken(room.code());

        WebSocketConfig wsConfig = new WebSocketConfig(rooms);
        CapturingChannelRegistration reg = new CapturingChannelRegistration();
        wsConfig.configureClientInboundChannel(reg);
        ChannelInterceptor interceptor = reg.first();
        MessageChannel dummyChannel = (msg, timeout) -> true;

        // 1. SUBSCRIBE không có token -> bị chặn
        assertThatThrownBy(() -> interceptor.preSend(
                stompMessage(StompCommand.SUBSCRIBE, "/topic/rooms/" + room.code() + "/subtitles", null, new HashMap<>()),
                dummyChannel))
                .isInstanceOf(MessagingException.class);

        // 2. CONNECT lưu X-Room-Token vào sessionAttributes -> SUBSCRIBE sau đó thành công
        Map<String, Object> attrs = new HashMap<>();
        interceptor.preSend(stompMessage(StompCommand.CONNECT, null, validToken, attrs), dummyChannel);
        assertThat(attrs.get("roomToken")).isEqualTo(validToken);

        Message<?> okSub = interceptor.preSend(
                stompMessage(StompCommand.SUBSCRIBE, "/topic/rooms/" + room.code() + "/subtitles", null, attrs),
                dummyChannel);
        assertThat(okSub).isNotNull();

        // 3. Client SEND trực tiếp vào /topic/** luôn bị chặn kể cả có token hợp lệ
        assertThatThrownBy(() -> interceptor.preSend(
                stompMessage(StompCommand.SEND, "/topic/rooms/" + room.code() + "/subtitles", validToken, attrs),
                dummyChannel))
                .isInstanceOf(MessagingException.class);

        // 4. Client SEND tới /app/rooms/{code}/rtc cần token hợp lệ
        assertThatThrownBy(() -> interceptor.preSend(
                stompMessage(StompCommand.SEND, "/app/rooms/" + room.code() + "/rtc", "bad-token", new HashMap<>()),
                dummyChannel))
                .isInstanceOf(MessagingException.class);

        Message<?> okSend = interceptor.preSend(
                stompMessage(StompCommand.SEND, "/app/rooms/" + room.code() + "/rtc", validToken, attrs),
                dummyChannel);
        assertThat(okSend).isNotNull();
    }

    @Test
    void authControllerMockMvcRegisterPlanUpgradeAndLogout() throws Exception {
        UserAccountService accounts = new UserAccountService();
        RateLimitService rl = new RateLimitService();
        MockMvc mvc = MockMvcBuilders.standaloneSetup(new AuthController(accounts, rl)).build();

        // Nâng gói khi chưa đăng nhập -> 401
        mvc.perform(post("/api/auth/plan")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"plan\":\"pro\"}"))
                .andExpect(status().isUnauthorized());

        // Đăng ký -> nhận cookie phiên HttpOnly
        MvcResult regRes = mvc.perform(post("/api/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"mvc@example.com\",\"name\":\"Mvc User\",\"password\":\"secret123\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.user.plan").value("free"))
                .andReturn();

        String setCookie = regRes.getResponse().getHeader("Set-Cookie");
        assertThat(setCookie).contains("jpvn_session=");
        String tok = setCookie.split("jpvn_session=")[1].split(";")[0];
        Cookie sessionCookie = new Cookie(AuthController.SESSION_COOKIE, tok);

        // Nâng cấp lên Pro khi có cookie hợp lệ -> 200
        mvc.perform(post("/api/auth/plan")
                        .cookie(sessionCookie)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"plan\":\"pro\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.user.plan").value("pro"));

        // Đăng xuất -> /me trả user null
        mvc.perform(post("/api/auth/logout").cookie(sessionCookie))
                .andExpect(status().isOk());
        mvc.perform(get("/api/auth/me").cookie(sessionCookie))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.user").doesNotExist());
    }

    @Test
    void subtitleApiControllerProtectsPresenceUtteranceUpgradeAndPostMeetingTranscript() throws Exception {
        JpVnProperties props = new JpVnProperties();
        props.getTranslation().setMymemoryEnabled(false);
        RoomService rooms = new RoomService();
        Room room = rooms.create("Tiếng Việt", "Host", "", "free", 15);
        TranscriptService transcript = new TranscriptService();
        LatencyTracker tracker = new LatencyTracker();
        DailyService daily = new DailyService(props);
        TranslationService translation = new TranslationService(props);
        ChatbotService chatbot = new ChatbotService(props, transcript, translation);
        RateLimitService rl = new RateLimitService();
        UserAccountService accounts = new UserAccountService();

        SubtitleApiController ctrl = new SubtitleApiController(
                rooms, null, tracker, daily, transcript, chatbot, rl, accounts);
        MockMvc mvc = MockMvcBuilders.standaloneSetup(ctrl).build();

        // /presence từ chối clientId rỗng -> 400
        mvc.perform(post("/api/rooms/" + room.code() + "/presence")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"clientId\":\"   \",\"leaving\":false}"))
                .andExpect(status().isBadRequest());

        // /presence hợp lệ -> trả token phòng và participants=1
        mvc.perform(post("/api/rooms/" + room.code() + "/presence")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"clientId\":\"client-1\",\"leaving\":false}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ok").value(true))
                .andExpect(jsonPath("$.participants").value(1))
                .andExpect(jsonPath("$.token").isNotEmpty());

        // /utterance không có token -> 401
        mvc.perform(post("/api/rooms/" + room.code() + "/utterance")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"text\":\"Xin chào\",\"speaker\":\"Host\",\"langHint\":\"vi\"}"))
                .andExpect(status().isUnauthorized());

        // /upgrade khi chưa đăng nhập -> 401
        mvc.perform(post("/api/rooms/" + room.code() + "/upgrade")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"plan\":\"pro\",\"durationLimitMinutes\":60}"))
                .andExpect(status().isUnauthorized());

        // Sau khi đóng phòng, token đọc biên bản (post-meeting) vẫn đọc được /transcript, còn token sai bị 401
        String readToken = rooms.issuePostMeetingReadToken(room.code());
        rooms.end(room.code());

        mvc.perform(get("/api/rooms/" + room.code() + "/transcript")
                        .header("X-Room-Token", "invalid-token"))
                .andExpect(status().isUnauthorized());

        mvc.perform(get("/api/rooms/" + room.code() + "/transcript")
                        .param("token", readToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.roomCode").value(room.code()));
    }

    @Test
    void documentAndRoomControllersEnforceValidationAndHostLeaveRules() throws Exception {
        JpVnProperties props = new JpVnProperties();
        props.getTranslation().setMymemoryEnabled(false);
        TranslationService translation = new TranslationService(props);
        DocumentTranslationService docService = new DocumentTranslationService(translation);
        RateLimitService rl = new RateLimitService();
        MockMvc docMvc = MockMvcBuilders.standaloneSetup(new DocumentController(docService, rl)).build();

        // Văn bản rỗng -> 400
        docMvc.perform(post("/api/translate/text")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"text\":\"   \",\"sourceLang\":\"vi\",\"targetLang\":\"ja\"}"))
                .andExpect(status().isBadRequest());

        // Định dạng file không hỗ trợ (.exe) -> 400
        MockMultipartFile badFile = new MockMultipartFile("file", "malware.exe", "application/octet-stream", "abc".getBytes());
        docMvc.perform(multipart("/api/documents/translate").file(badFile))
                .andExpect(status().isBadRequest());

        // RoomController: khách chưa đăng nhập gửi plan=business vẫn bị ép về free 15p; khách rời không đóng phòng chủ
        RoomService rooms = new RoomService();
        TranscriptService transcript = new TranscriptService();
        LatencyTracker tracker = new LatencyTracker();
        DailyService daily = new DailyService(props);
        ChatbotService chatbot = new ChatbotService(props, transcript, translation);
        UserAccountService accounts = new UserAccountService();
        MockMvc roomMvc = MockMvcBuilders.standaloneSetup(
                new RoomController(rooms, tracker, daily, transcript, chatbot, accounts)).build();

        MockHttpSession hostSession = new MockHttpSession();
        MvcResult created = roomMvc.perform(post("/rooms")
                        .session(hostSession)
                        .param("language", "Tiếng Việt")
                        .param("name", "Host")
                        .param("plan", "business")
                        .param("durationLimitMinutes", "240"))
                .andExpect(status().is3xxRedirection())
                .andReturn();
        String redirected = created.getResponse().getRedirectedUrl();
        assertThat(redirected).startsWith("/rooms/");
        String code = redirected.substring("/rooms/".length()).split("\\?")[0];
        Room stored = rooms.find(code).orElseThrow();
        assertThat(stored.plan()).isEqualTo("free");
        assertThat(stored.durationLimitMinutes()).isEqualTo(15);

        // Khi phòng đang có 2 người (chủ phòng + khách), khách gọi /leave -> phòng KHÔNG bị đóng
        rooms.tryEnterParticipant(code, "host-c1");
        rooms.tryEnterParticipant(code, "guest-c2");
        MockHttpSession guestSession = new MockHttpSession();
        roomMvc.perform(post("/rooms/" + code + "/leave").session(guestSession))
                .andExpect(status().is3xxRedirection());
        assertThat(rooms.find(code)).isPresent();

        // Khi chủ phòng gọi /leave với hostSession -> phòng mới bị đóng hoàn toàn
        roomMvc.perform(post("/rooms/" + code + "/leave").session(hostSession))
                .andExpect(status().is3xxRedirection());
        assertThat(rooms.find(code)).isEmpty();
    }
}
