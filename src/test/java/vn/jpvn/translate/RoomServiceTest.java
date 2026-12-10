package vn.jpvn.translate;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import vn.jpvn.translate.room.Room;
import vn.jpvn.translate.room.RoomService;

class RoomServiceTest {

    @Test
    void createsRoomThatCanBeFoundAndEnded() {
        RoomService service = new RoomService();
        Room room = service.create("Tiếng Việt");

        assertThat(room.code()).matches("[A-Z2-9]{4}-[A-Z2-9]{4}");
        assertThat(service.find(room.code().toLowerCase())).isPresent();
        assertThat(service.find(room.code().replace("-", "").toLowerCase())).isPresent();
        assertThat(service.find(room.code().replace("-", " "))).isPresent();

        service.end(room.code());
        assertThat(service.find(room.code())).isEmpty();
    }
}
