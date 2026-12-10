package vn.jpvn.translate.web;

import java.util.Map;
import org.springframework.messaging.handler.annotation.DestinationVariable;
import org.springframework.messaging.handler.annotation.MessageMapping;
import org.springframework.messaging.handler.annotation.Payload;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.stereotype.Controller;
import vn.jpvn.translate.room.RoomService;

/**
 * Chuyển tiếp tín hiệu WebRTC P2P (offer / answer / ice / ready) giữa 2 máy trong phòng (F06).
 */
@Controller
public class RtcSignalingController {

    private final SimpMessagingTemplate messagingTemplate;

    public RtcSignalingController(SimpMessagingTemplate messagingTemplate) {
        this.messagingTemplate = messagingTemplate;
    }

    @MessageMapping("/rooms/{code}/rtc")
    public void relaySignal(@DestinationVariable String code, @Payload Map<String, Object> signal) {
        String normalized = RoomService.normalize(code);
        messagingTemplate.convertAndSend("/topic/rooms/" + normalized + "/rtc", signal);
    }
}
