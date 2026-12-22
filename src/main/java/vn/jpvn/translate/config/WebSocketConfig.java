package vn.jpvn.translate.config;

import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Configuration;
import org.springframework.messaging.Message;
import org.springframework.messaging.MessageChannel;
import org.springframework.messaging.MessagingException;
import org.springframework.messaging.simp.config.ChannelRegistration;
import org.springframework.messaging.simp.config.MessageBrokerRegistry;
import org.springframework.messaging.simp.stomp.StompCommand;
import org.springframework.messaging.simp.stomp.StompHeaderAccessor;
import org.springframework.messaging.support.ChannelInterceptor;
import org.springframework.messaging.support.MessageHeaderAccessor;
import org.springframework.web.socket.config.annotation.EnableWebSocketMessageBroker;
import org.springframework.web.socket.config.annotation.StompEndpointRegistry;
import org.springframework.web.socket.config.annotation.WebSocketMessageBrokerConfigurer;
import vn.jpvn.translate.room.RoomService;

@Configuration
@EnableWebSocketMessageBroker
public class WebSocketConfig implements WebSocketMessageBrokerConfigurer {

    private static final Pattern ROOM_DEST_RE = Pattern.compile("^/(?:topic|app)/rooms/([^/]+)/");

    @Value("${jpvn.allowed-origins:http://localhost:*,http://127.0.0.1:*,https://localhost:*}")
    private String[] allowedOrigins;

    private final RoomService roomService;

    public WebSocketConfig(RoomService roomService) {
        this.roomService = roomService;
    }

    @Override
    public void configureMessageBroker(MessageBrokerRegistry registry) {
        registry.enableSimpleBroker("/topic");
        registry.setApplicationDestinationPrefixes("/app");
    }

    @Override
    public void registerStompEndpoints(StompEndpointRegistry registry) {
        registry.addEndpoint("/ws").setAllowedOriginPatterns(allowedOrigins);
    }

    @Override
    public void configureClientInboundChannel(ChannelRegistration registration) {
        registration.interceptors(new ChannelInterceptor() {
            @Override
            public Message<?> preSend(Message<?> message, MessageChannel channel) {
                StompHeaderAccessor accessor = MessageHeaderAccessor.getAccessor(message, StompHeaderAccessor.class);
                if (accessor == null || accessor.getCommand() == null) {
                    return message;
                }
                StompCommand cmd = accessor.getCommand();
                Map<String, Object> attrs = accessor.getSessionAttributes();

                if (cmd == StompCommand.CONNECT) {
                    String tok = accessor.getFirstNativeHeader("X-Room-Token");
                    if (tok != null && !tok.isBlank() && attrs != null) {
                        attrs.put("roomToken", tok.trim());
                    }
                    return message;
                }

                if (cmd == StompCommand.SUBSCRIBE || cmd == StompCommand.SEND) {
                    String dest = accessor.getDestination();
                    if (dest == null) {
                        throw new MessagingException("Thiếu đích đến STOMP.");
                    }
                    // Chặn client gửi trực tiếp vào broker /topic/** (chỉ server mới được broadcast phụ đề)
                    if (cmd == StompCommand.SEND && dest.startsWith("/topic/")) {
                        throw new MessagingException("Không được phép gửi trực tiếp tới /topic.");
                    }
                    Matcher m = ROOM_DEST_RE.matcher(dest);
                    if (m.find()) {
                        String code = RoomService.normalize(m.group(1));
                        String token = accessor.getFirstNativeHeader("X-Room-Token");
                        if ((token == null || token.isBlank()) && attrs != null) {
                            Object saved = attrs.get("roomToken");
                            token = saved != null ? saved.toString() : "";
                        }
                        if (!roomService.isValidJoinToken(code, token)) {
                            throw new MessagingException("Cần xác thực người tham gia phòng (X-Room-Token) cho WebSocket.");
                        }
                    }
                }
                return message;
            }
        });
    }
}
