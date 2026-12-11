package vn.jpvn.translate.web;

import java.io.IOException;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseBody;
import org.springframework.web.multipart.MultipartFile;
import vn.jpvn.translate.document.DocumentTranslationService;
import vn.jpvn.translate.speech.LanguageDetector;

@Controller
public class DocumentController {

    public record TextTranslateRequest(String text, String sourceLang, String targetLang, String glossary) {}

    private final DocumentTranslationService documentService;

    public DocumentController(DocumentTranslationService documentService) {
        this.documentService = documentService;
    }

    /** Màn hình dịch văn bản & tài liệu đối tác */
    @GetMapping("/documents")
    public String documentsPage() {
        return "documents";
    }

    @PostMapping("/api/translate/text")
    @ResponseBody
    public ResponseEntity<?> translateText(@RequestBody TextTranslateRequest req) {
        if (req == null || req.text() == null || req.text().isBlank()) {
            return ResponseEntity.badRequest().body(Map.of("error", "Vui lòng dán hoặc nhập đoạn văn bản cần dịch."));
        }
        try {
            long start = System.currentTimeMillis();
            String src = (req.sourceLang() != null && !"auto".equalsIgnoreCase(req.sourceLang()))
                    ? LanguageDetector.normalize(req.sourceLang())
                    : LanguageDetector.detect(req.text(), "vi");
            String dst = (req.targetLang() != null && !"auto".equalsIgnoreCase(req.targetLang()))
                    ? LanguageDetector.normalize(req.targetLang())
                    : LanguageDetector.opposite(src);
            DocumentTranslationService.TranslationSummary summary = documentService.translateDocument(
                    req.text().getBytes(StandardCharsets.UTF_8),
                    "paste.txt",
                    src,
                    dst,
                    req.glossary() != null ? req.glossary() : "");
            String translated = documentService.findFile(summary.id())
                    .map(f -> new String(f.content(), StandardCharsets.UTF_8))
                    .orElse("");
            documentService.deleteFile(summary.id());
            return ResponseEntity.ok(Map.of(
                    "sourceLang", src,
                    "targetLang", dst,
                    "translatedText", translated,
                    "glossaryHits", summary.glossaryHits(),
                    "latencyMs", Math.max(1, System.currentTimeMillis() - start)
            ));
        } catch (Exception e) {
            return ResponseEntity.internalServerError().body(Map.of("error", "Không thể dịch văn bản: " + e.getMessage()));
        }
    }

    @PostMapping("/api/documents/translate")
    @ResponseBody
    public ResponseEntity<?> translate(
            @RequestParam("file") MultipartFile file,
            @RequestParam(defaultValue = "vi") String sourceLang,
            @RequestParam(defaultValue = "ja") String targetLang,
            @RequestParam(defaultValue = "") String glossary) {
        try {
            DocumentTranslationService.TranslationSummary summary = documentService.translateDocument(
                    file.getBytes(),
                    file.getOriginalFilename(),
                    sourceLang,
                    targetLang,
                    glossary);
            return ResponseEntity.ok(summary);
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
        } catch (IOException e) {
            return ResponseEntity.internalServerError().body(Map.of("error", "Không đọc được file: " + e.getMessage()));
        }
    }

    @GetMapping("/api/documents/{id}/download")
    public ResponseEntity<byte[]> download(@PathVariable String id) {
        return documentService.findFile(id)
                .map(file -> {
                    String encoded = URLEncoder.encode(file.outputFilename(), StandardCharsets.UTF_8).replace("+", "%20");
                    return ResponseEntity.ok()
                            .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename*=UTF-8''" + encoded)
                            .contentType(MediaType.parseMediaType(file.contentType()))
                            .body(file.content());
                })
                .orElseGet(() -> ResponseEntity.notFound().build());
    }

    @DeleteMapping("/api/documents/{id}")
    @ResponseBody
    public ResponseEntity<Map<String, Object>> deleteNow(@PathVariable String id) {
        boolean deleted = documentService.deleteFile(id);
        return ResponseEntity.ok(Map.of("deleted", deleted));
    }
}
