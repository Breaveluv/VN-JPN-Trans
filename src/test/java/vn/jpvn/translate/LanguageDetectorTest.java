package vn.jpvn.translate;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import vn.jpvn.translate.speech.LanguageDetector;

class LanguageDetectorTest {

    @Test
    void detectsFiveLanguagesCorrectly() {
        assertThat(LanguageDetector.detect("今日は来週のスケジュールについて話したいです。", "vi")).isEqualTo("ja");
        assertThat(LanguageDetector.detect("こんにちは", "vi")).isEqualTo("ja");
        assertThat(LanguageDetector.detect("Hôm nay mình muốn bàn về lịch làm việc.", "ja")).isEqualTo("vi");
        assertThat(LanguageDetector.detect("We will deploy the API tomorrow.", "ja")).isEqualTo("en");
        assertThat(LanguageDetector.detect("We will deploy the API tomorrow.", "vi")).isEqualTo("en");
        assertThat(LanguageDetector.detect("안녕하세요, 내일 회의 일정 확인 부탁드립니다.", "vi")).isEqualTo("ko");
        assertThat(LanguageDetector.detect("你好，我们明天讨论项目进度。", "vi")).isEqualTo("zh");
        assertThat(LanguageDetector.opposite("ja")).isEqualTo("vi");
        assertThat(LanguageDetector.opposite("vi")).isEqualTo("ja");
    }
}
