package vn.jpvn.translate;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import vn.jpvn.translate.speech.LanguageDetector;

class LanguageDetectorTest {

    @Test
    void detectsJapaneseAndVietnameseCorrectly() {
        assertThat(LanguageDetector.detect("今日は来週のスケジュールについて話したいです。", "vi")).isEqualTo("ja");
        assertThat(LanguageDetector.detect("こんにちは", "vi")).isEqualTo("ja");
        assertThat(LanguageDetector.detect("Hôm nay mình muốn bàn về lịch làm việc.", "ja")).isEqualTo("vi");
        assertThat(LanguageDetector.opposite("ja")).isEqualTo("vi");
        assertThat(LanguageDetector.opposite("vi")).isEqualTo("ja");
    }
}
