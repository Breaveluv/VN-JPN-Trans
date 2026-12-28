package vn.jpvn.translate.document;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.text.PDFTextStripper;
import org.apache.poi.openxml4j.util.ZipSecureFile;
import org.apache.poi.ss.usermodel.Cell;
import org.apache.poi.ss.usermodel.CellType;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.apache.poi.xwpf.usermodel.XWPFDocument;
import org.apache.poi.xwpf.usermodel.XWPFParagraph;
import org.apache.poi.xwpf.usermodel.XWPFRun;
import org.apache.poi.xwpf.usermodel.XWPFTable;
import org.apache.poi.xwpf.usermodel.XWPFTableCell;
import org.apache.poi.xwpf.usermodel.XWPFTableRow;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import vn.jpvn.translate.speech.LanguageDetector;
import vn.jpvn.translate.translation.GlossaryProcessor;
import vn.jpvn.translate.translation.TranslationService;

/**
 * Dịch tài liệu đối tác (PDF, Word .docx, Excel .xlsx) (F09).
 * - Giữ bố cục, bảng biểu với Word & Excel
 * - Áp dụng glossary thuật ngữ riêng của đối tác (định dạng: thuật ngữ gốc = bản dịch)
 * - Tự động xóa file tạm sau RETENTION_MINUTES (15 phút) để đảm bảo bảo mật dữ liệu đối tác
 */
@Service
public class DocumentTranslationService {

    private static final Logger log = LoggerFactory.getLogger(DocumentTranslationService.class);
    public static final long RETENTION_MINUTES = 15L;
    private static final int MAX_SEGMENTS = 1000;
    private static final int MAX_TEMP_FILES = 100;

    static {
        // Chặn zip-bomb trên file Office (.docx / .xlsx)
        ZipSecureFile.setMinInflateRatio(0.05);
    }

    public record TranslatedFile(
            String id,
            String originalFilename,
            String outputFilename,
            String contentType,
            byte[] content,
            int translatedSegments,
            int glossaryHits,
            Instant createdAt,
            Instant expiresAt) {}

    public record TranslationSummary(
            String id,
            String outputFilename,
            int translatedSegments,
            int glossaryHits,
            long retentionMinutes,
            String expiresAt) {}

    private final TranslationService translationService;
    private final Map<String, TranslatedFile> tempStore = new ConcurrentHashMap<>();

    public DocumentTranslationService(TranslationService translationService) {
        this.translationService = translationService;
    }

    public TranslationSummary translateDocument(
            byte[] inputBytes,
            String filename,
            String sourceLang,
            String targetLang,
            String glossaryText) throws IOException {
        return translateDocument(inputBytes, filename, sourceLang, targetLang, glossaryText, "polite");
    }

    public TranslationSummary translateDocument(
            byte[] inputBytes,
            String filename,
            String sourceLang,
            String targetLang,
            String glossaryText,
            String tone) throws IOException {
        if (inputBytes == null || inputBytes.length == 0) {
            throw new IllegalArgumentException("File tải lên bị rỗng.");
        }
        String safeName = (filename == null || filename.isBlank()) ? "document.txt" : filename;
        String lower = safeName.toLowerCase();
        String src = LanguageDetector.normalize(sourceLang);
        String dst = (targetLang == null || targetLang.isBlank())
                ? LanguageDetector.opposite(src)
                : LanguageDetector.normalize(targetLang);
        String safeTone = TranslationService.normalizeTone(tone);

        Map<String, String> glossary = parseGlossary(glossaryText);
        int[] counters = new int[]{0, 0}; // [translatedSegments, glossaryHits]

        byte[] outputBytes;
        String outputName;
        String contentType;

        if (lower.endsWith(".docx")) {
            outputBytes = translateDocx(inputBytes, src, dst, safeTone, glossary, counters);
            outputName = appendSuffix(safeName, "_" + dst);
            contentType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
        } else if (lower.endsWith(".xlsx")) {
            outputBytes = translateXlsx(inputBytes, src, dst, safeTone, glossary, counters);
            outputName = appendSuffix(safeName, "_" + dst);
            contentType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
        } else if (lower.endsWith(".pdf")) {
            outputBytes = translatePdfToDocx(inputBytes, src, dst, safeTone, glossary, counters);
            outputName = replaceExtension(safeName, "_" + dst + ".docx");
            contentType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
        } else if (lower.endsWith(".txt")) {
            String raw = new String(inputBytes, StandardCharsets.UTF_8);
            String translated = translateLines(raw, src, dst, safeTone, glossary, counters);
            outputBytes = translated.getBytes(StandardCharsets.UTF_8);
            outputName = appendSuffix(safeName, "_" + dst);
            contentType = "text/plain; charset=UTF-8";
        } else {
            throw new IllegalArgumentException("Định dạng chưa hỗ trợ. Vui lòng tải lên .docx, .xlsx, .pdf hoặc .txt.");
        }

        if (tempStore.size() >= MAX_TEMP_FILES) {
            purgeExpiredFiles();
        }
        String id = UUID.randomUUID().toString();
        Instant now = Instant.now();
        Instant expires = now.plus(Duration.ofMinutes(RETENTION_MINUTES));

        TranslatedFile file = new TranslatedFile(
                id, safeName, outputName, contentType, outputBytes,
                counters[0], counters[1], now, expires);
        tempStore.put(id, file);

        return new TranslationSummary(
                id, outputName, counters[0], counters[1], RETENTION_MINUTES, expires.toString());
    }

    public Optional<TranslatedFile> findFile(String id) {
        TranslatedFile file = tempStore.get(id);
        if (file == null) return Optional.empty();
        if (Instant.now().isAfter(file.expiresAt())) {
            tempStore.remove(id);
            return Optional.empty();
        }
        return Optional.of(file);
    }

    public boolean deleteFile(String id) {
        return tempStore.remove(id) != null;
    }

    /** Tự động dọn file quá thời hạn lưu trữ mỗi phút */
    @Scheduled(fixedRate = 60_000)
    public void purgeExpiredFiles() {
        Instant now = Instant.now();
        tempStore.entrySet().removeIf(entry -> {
            boolean expired = now.isAfter(entry.getValue().expiresAt());
            if (expired) {
                log.info("Purged expired partner document: {}", entry.getKey());
            }
            return expired;
        });
    }

    public static Map<String, String> parseGlossary(String raw) {
        return GlossaryProcessor.parse(raw);
    }

    private byte[] translateDocx(
            byte[] bytes, String src, String dst, String tone, Map<String, String> glossary, int[] counters) throws IOException {
        try (XWPFDocument doc = new XWPFDocument(new ByteArrayInputStream(bytes));
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            for (XWPFParagraph p : doc.getParagraphs()) {
                translateParagraphInPlace(p, src, dst, tone, glossary, counters);
            }
            for (XWPFTable table : doc.getTables()) {
                for (XWPFTableRow row : table.getRows()) {
                    for (XWPFTableCell cell : row.getTableCells()) {
                        for (XWPFParagraph p : cell.getParagraphs()) {
                            translateParagraphInPlace(p, src, dst, tone, glossary, counters);
                        }
                    }
                }
            }
            doc.write(out);
            return out.toByteArray();
        }
    }

    private void translateParagraphInPlace(
            XWPFParagraph paragraph, String src, String dst, String tone, Map<String, String> glossary, int[] counters) {
        String text = paragraph.getText();
        if (text == null || text.isBlank()) return;
        String translated = translateSegmentWithGlossary(text, src, dst, tone, glossary, counters);
        List<XWPFRun> runs = paragraph.getRuns();
        if (runs == null || runs.isEmpty()) {
            paragraph.createRun().setText(translated);
            return;
        }
        // Chỉ thay thế nội dung các run văn bản, giữ nguyên các run chứa ảnh/hình vẽ nhúng
        boolean placed = false;
        for (int i = runs.size() - 1; i >= 0; i--) {
            XWPFRun run = runs.get(i);
            boolean hasMedia = !run.getEmbeddedPictures().isEmpty()
                    || (run.getCTR() != null && run.getCTR().sizeOfDrawingArray() > 0);
            if (hasMedia) continue;
            if (!placed) {
                run.setText(translated, 0);
                placed = true;
            } else {
                paragraph.removeRun(i);
            }
        }
        if (!placed) {
            paragraph.createRun().setText(translated);
        }
    }

    private byte[] translateXlsx(
            byte[] bytes, String src, String dst, String tone, Map<String, String> glossary, int[] counters) throws IOException {
        try (XSSFWorkbook wb = new XSSFWorkbook(new ByteArrayInputStream(bytes));
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            for (int s = 0; s < wb.getNumberOfSheets(); s++) {
                Sheet sheet = wb.getSheetAt(s);
                for (Row row : sheet) {
                    for (Cell cell : row) {
                        if (cell.getCellType() == CellType.STRING) {
                            String val = cell.getStringCellValue();
                            if (val != null && !val.isBlank()) {
                                cell.setCellValue(translateSegmentWithGlossary(val, src, dst, tone, glossary, counters));
                            }
                        }
                    }
                }
            }
            wb.write(out);
            return out.toByteArray();
        }
    }

    private byte[] translatePdfToDocx(
            byte[] bytes, String src, String dst, String tone, Map<String, String> glossary, int[] counters) throws IOException {
        try (PDDocument pdf = Loader.loadPDF(bytes);
             XWPFDocument doc = new XWPFDocument();
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            PDFTextStripper stripper = new PDFTextStripper();
            int pages = Math.min(pdf.getNumberOfPages(), 50);
            for (int page = 1; page <= pages; page++) {
                stripper.setStartPage(page);
                stripper.setEndPage(page);
                String pageText = stripper.getText(pdf);
                if (pages > 1) {
                    XWPFParagraph header = doc.createParagraph();
                    XWPFRun hr = header.createRun();
                    hr.setBold(true);
                    hr.setText("--- Trang " + page + " / " + pages + " ---");
                }
                for (String line : pageText.split("\\r?\\n")) {
                    if (line.isBlank()) continue;
                    XWPFParagraph p = doc.createParagraph();
                    p.createRun().setText(translateSegmentWithGlossary(line.trim(), src, dst, tone, glossary, counters));
                }
            }
            doc.write(out);
            return out.toByteArray();
        }
    }

    private String translateLines(
            String raw, String src, String dst, String tone, Map<String, String> glossary, int[] counters) {
        StringBuilder sb = new StringBuilder();
        String[] lines = raw.split("\\r?\\n", -1);
        for (int i = 0; i < lines.length; i++) {
            String line = lines[i];
            if (!line.isBlank()) {
                sb.append(translateSegmentWithGlossary(line, src, dst, tone, glossary, counters));
            }
            if (i < lines.length - 1) sb.append("\n");
        }
        return sb.toString();
    }

    private String translateSegmentWithGlossary(
            String text, String src, String dst, String tone, Map<String, String> glossary, int[] counters) {
        if (counters[0] >= MAX_SEGMENTS) {
            throw new IllegalArgumentException("Tài liệu vượt quá giới hạn " + MAX_SEGMENTS + " đoạn/ô mỗi lần dịch. Vui lòng chia nhỏ file.");
        }
        counters[0]++;
        GlossaryProcessor.MaskedText masked = GlossaryProcessor.applyPlaceholders(text, glossary);
        counters[1] += masked.hits();
        String translated = translationService.translate(masked.maskedText(), src, dst, tone).translatedText();
        return GlossaryProcessor.restorePlaceholders(translated, masked.placeholders());
    }

    private static String appendSuffix(String name, String suffix) {
        int dot = name.lastIndexOf('.');
        if (dot <= 0) return name + suffix;
        return name.substring(0, dot) + suffix + name.substring(dot);
    }

    private static String replaceExtension(String name, String newExt) {
        int dot = name.lastIndexOf('.');
        if (dot <= 0) return name + newExt;
        return name.substring(0, dot) + newExt;
    }
}
