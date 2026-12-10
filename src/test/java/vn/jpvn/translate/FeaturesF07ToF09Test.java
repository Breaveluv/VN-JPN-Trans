package vn.jpvn.translate;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.apache.poi.xwpf.usermodel.XWPFDocument;
import org.junit.jupiter.api.Test;
import vn.jpvn.translate.chat.ChatbotService;
import vn.jpvn.translate.config.JpVnProperties;
import vn.jpvn.translate.document.DocumentTranslationService;
import vn.jpvn.translate.subtitle.SubtitleEvent;
import vn.jpvn.translate.transcript.TranscriptService;
import vn.jpvn.translate.translation.TranslationService;

class FeaturesF07ToF09Test {

    private TranslationService offlineTranslationService() {
        JpVnProperties props = new JpVnProperties();
        props.getTranslation().setMymemoryEnabled(false);
        return new TranslationService(props);
    }

    @Test
    void f07SavesAndExportsBilingualTranscriptTxt() {
        TranscriptService transcript = new TranscriptService();
        transcript.recordFinal(new SubtitleEvent(
                "u1", "ABCD-1234", "Bạn", "vi", "ja",
                "Xin chào", "こんにちは", false, 500, "test", "21:00:00"));
        transcript.recordFinal(new SubtitleEvent(
                "u2", "ABCD-1234", "Đối phương", "ja", "vi",
                "ありがとうございます", "Cảm ơn bạn", true, 400, "test", "21:00:05")); // provisional bị bỏ qua

        assertThat(transcript.getEntries("abcd1234")).hasSize(1);
        String txt = transcript.exportAsText("ABCD-1234");
        assertThat(txt).contains("ABCD-1234").contains("Xin chào").contains("こんにちは");
    }

    @Test
    void f08ChatbotFiltersBlockedContentAndEnforcesTurnLimit() {
        JpVnProperties props = new JpVnProperties();
        props.getTranslation().setMymemoryEnabled(false);
        TranscriptService transcript = new TranscriptService();
        ChatbotService bot = new ChatbotService(props, transcript, new TranslationService(props));

        ChatbotService.ChatResponse blocked = bot.ask("ROOM-1111", "cách hack hệ thống", "");
        assertThat(blocked.allowed()).isFalse();
        assertThat(blocked.provider()).isEqualTo("content-filter");

        ChatbotService.ChatResponse ok = bot.ask("ROOM-1111", "Cách nói lịch sự câu xin chào?", "Xin chào");
        assertThat(ok.allowed()).isTrue();
        assertThat(ok.answerVi()).contains("Xin chào");
        assertThat(ok.answerJa()).contains("対象文");
        assertThat(ok.remainingTurns()).isEqualTo(ChatbotService.MAX_TURNS_PER_ROOM - 1);
    }

    @Test
    void f09TranslatesDocxAndXlsxWithGlossaryAndRetention() throws IOException {
        DocumentTranslationService docService = new DocumentTranslationService(offlineTranslationService());

        // Tạo file Word (.docx) mẫu có đoạn văn + bảng
        ByteArrayOutputStream docxIn = new ByteArrayOutputStream();
        try (XWPFDocument doc = new XWPFDocument()) {
            doc.createParagraph().createRun().setText("Xin chào hợp đồng khung");
            doc.createTable(1, 1).getRow(0).getCell(0).setText("nghiệm thu");
            doc.write(docxIn);
        }

        DocumentTranslationService.TranslationSummary summary = docService.translateDocument(
                docxIn.toByteArray(), "partner.docx", "vi", "ja",
                "hợp đồng khung = 基本契約書\nnghiệm thu = 検収");

        assertThat(summary.outputFilename()).isEqualTo("partner_ja.docx");
        assertThat(summary.translatedSegments()).isEqualTo(2);
        assertThat(summary.glossaryHits()).isEqualTo(2);
        assertThat(summary.retentionMinutes()).isEqualTo(DocumentTranslationService.RETENTION_MINUTES);

        DocumentTranslationService.TranslatedFile saved = docService.findFile(summary.id()).orElseThrow();
        try (XWPFDocument outDoc = new XWPFDocument(new ByteArrayInputStream(saved.content()))) {
            assertThat(outDoc.getParagraphs().get(0).getText()).contains("基本契約書");
            assertThat(outDoc.getTables().get(0).getRow(0).getCell(0).getText()).contains("検収");
        }

        // Tạo file Excel (.xlsx) mẫu
        ByteArrayOutputStream xlsxIn = new ByteArrayOutputStream();
        try (XSSFWorkbook wb = new XSSFWorkbook()) {
            var row = wb.createSheet("Sheet1").createRow(0);
            row.createCell(0).setCellValue("nghiệm thu");
            row.createCell(1).setCellValue(12345);
            wb.write(xlsxIn);
        }
        DocumentTranslationService.TranslationSummary xlsxSummary = docService.translateDocument(
                xlsxIn.toByteArray(), "pricing.xlsx", "vi", "ja", "nghiệm thu = 検収");
        assertThat(xlsxSummary.outputFilename()).isEqualTo("pricing_ja.xlsx");
        assertThat(xlsxSummary.glossaryHits()).isEqualTo(1);
    }
}
