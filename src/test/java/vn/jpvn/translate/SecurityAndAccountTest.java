package vn.jpvn.translate;

import static org.junit.jupiter.api.Assertions.*;

import org.junit.jupiter.api.Test;
import vn.jpvn.translate.auth.UserAccountService;
import vn.jpvn.translate.config.RateLimitService;
import vn.jpvn.translate.room.Room;
import vn.jpvn.translate.room.RoomService;

class SecurityAndAccountTest {

    @Test
    void hashesRoomPasswordAndVerifiesSafely() {
        RoomService rooms = new RoomService();
        Room r = rooms.create("Tiếng Việt", "Nam", "secret123", "free", 15);
        assertTrue(r.hasPassword());
        assertNotEquals("secret123", r.password());
        assertTrue(r.password().startsWith("sha256$"));
        assertTrue(rooms.verifyPassword(r.code(), "secret123"));
        assertFalse(rooms.verifyPassword(r.code(), "wrong"));
    }

    @Test
    void enforcesMaxTwoParticipantsAndPlanUpgrade() {
        RoomService rooms = new RoomService();
        Room r = rooms.create("Tiếng Việt", "Nam", "", "free", 15);
        assertTrue(rooms.tryEnterParticipant(r.code(), "c1"));
        assertTrue(rooms.tryEnterParticipant(r.code(), "c2"));
        assertFalse(rooms.tryEnterParticipant(r.code(), "c3"));
        assertEquals(2, rooms.participantCount(r.code()));

        rooms.leaveParticipant(r.code(), "c2");
        assertTrue(rooms.tryEnterParticipant(r.code(), "c3"));

        Room upgraded = rooms.upgradePlan(r.code(), "pro", 60).orElseThrow();
        assertEquals("pro", upgraded.plan());
        assertEquals(60, upgraded.durationLimitMinutes());
    }

    @Test
    void registersLogsInAndUpgradesUserAccount() {
        UserAccountService accounts = new UserAccountService();
        var reg = accounts.register("nam@example.com", "Nguyễn Nam", "123456");
        assertTrue(reg.ok());
        assertEquals("free", reg.user().plan());
        assertNotNull(reg.token());

        var upgraded = accounts.updatePlan(reg.token(), "business").orElseThrow();
        assertEquals("business", upgraded.plan());
        assertEquals(240, upgraded.maxMinutes());

        var login = accounts.login("nam@example.com", "123456");
        assertTrue(login.ok());
        assertEquals("business", login.user().plan());
        assertFalse(accounts.login("nam@example.com", "wrongpass").ok());

        accounts.logout(reg.token());
        assertTrue(accounts.findBySession(reg.token()).isEmpty());
    }

    @Test
    void rateLimiterBlocksRequestsAboveThreshold() {
        RateLimitService rl = new RateLimitService();
        assertTrue(rl.allow("1.2.3.4", "translate", 2));
        assertTrue(rl.allow("1.2.3.4", "translate", 2));
        assertFalse(rl.allow("1.2.3.4", "translate", 2));
        assertTrue(rl.allow("5.6.7.8", "translate", 2));

        assertTrue(rl.allowDaily("ip:1.2.3.4", "chat", 2));
        assertTrue(rl.allowDaily("ip:1.2.3.4", "chat", 2));
        assertFalse(rl.allowDaily("ip:1.2.3.4", "chat", 2));
    }

    @Test
    void roomJoinTokenProtectsTranscriptAccess() {
        RoomService rooms = new RoomService();
        Room r = rooms.create("Tiếng Việt", "Nam", "", "free", 15);
        assertFalse(rooms.isValidJoinToken(r.code(), null));
        assertFalse(rooms.isValidJoinToken(r.code(), "fake-token"));
        String token = rooms.issueJoinToken(r.code());
        assertTrue(rooms.isValidJoinToken(r.code(), token));
        String readToken = rooms.issuePostMeetingReadToken(r.code());
        rooms.end(r.code());
        assertFalse(rooms.isValidJoinToken(r.code(), token));
        assertTrue(rooms.isValidTranscriptReadToken(r.code(), readToken));
        assertFalse(rooms.isValidTranscriptReadToken(r.code(), "invalid"));
    }

    @Test
    void rejectsBlankClientIdOnParticipantEntry() {
        RoomService rooms = new RoomService();
        Room r = rooms.create("Tiếng Việt", "Nam", "", "free", 15);
        assertFalse(rooms.tryEnterParticipant(r.code(), null));
        assertFalse(rooms.tryEnterParticipant(r.code(), "   "));
        assertEquals(0, rooms.participantCount(r.code()));
    }
}
