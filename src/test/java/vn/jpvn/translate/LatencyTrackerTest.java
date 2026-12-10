package vn.jpvn.translate;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import vn.jpvn.translate.metrics.LatencyTracker;

class LatencyTrackerTest {

    @Test
    void tracksProvisionalAndFinalLatencyAndExceedRates() {
        LatencyTracker tracker = new LatencyTracker();
        tracker.record("ABCD-1234", true, 1200);
        tracker.record("ABCD-1234", true, 2400);
        tracker.record("ABCD-1234", false, 3000);
        tracker.record("ABCD-1234", false, 4500);

        LatencyTracker.RoomMetrics m = tracker.getMetrics("ABCD-1234");
        assertThat(m.provisionalCount()).isEqualTo(2);
        assertThat(m.avgProvisionalMs()).isEqualTo(1800.0);
        assertThat(m.provisionalExceedRatePct()).isEqualTo(50.0);
        assertThat(m.finalCount()).isEqualTo(2);
        assertThat(m.avgFinalMs()).isEqualTo(3750.0);
        assertThat(m.finalExceedRatePct()).isEqualTo(50.0);

        tracker.clear("ABCD-1234");
        assertThat(tracker.getMetrics("ABCD-1234").finalCount()).isZero();
    }
}
