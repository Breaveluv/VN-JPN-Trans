package vn.jpvn.translate.web;

import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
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
import vn.jpvn.translate.config.RateLimitService;
import vn.jpvn.translate.document.DocumentTranslationService;
import vn.jpvn.translate.speech.LanguageDetector;

@Controller
public class DocumentController {

    private static final int MAX_TEXT_CHARS = 10_000;
    private static final int MAX_TEXT_LINES = 200;

    public record TextTranslateRequest(String text, String sourceLang, String targetLang, String glossary, String tone) {}

    private final DocumentTranslationService documentService;
    private final RateLimitService rateLimit;

    public DocumentController(DocumentTranslationService documentService, RateLimitService rateLimit) {
        this.documentService = documentService;
        this.rateLimit = rateLimit;
    }

    /** Màn hình dịch văn bản & tài liệu đối tác */
    @GetMapping("/documents")
    public String documentsPage() {
        return "documents";
    }

    @PostMapping("/api/translate/text")
    @ResponseBody
    public ResponseEntity<?> translateText(@RequestBody TextTranslateRequest req, HttpServletRequest httpReq) {
        if (!rateLimit.allow(httpReq.getRemoteAddr(), "translate-text", 30)) {
            return ResponseEntity.status(HttpStatus.TOO_MANY_REQUESTS)
                    .body(Map.of("error", "Bạn thao tác quá nhanh, vui lòng thử lại sau ít giây."));
        }
        if (req == null || req.text() == null || req.text().isBlank()) {
            return ResponseEntity.badRequest().body(Map.of("error", "Vui lòng dán hoặc nhập đoạn văn bản cần dịch."));
        }
        if (req.text().length() > MAX_TEXT_CHARS) {
            return ResponseEntity.badRequest().body(Map.of("error", "Văn bản quá dài (tối đa " + MAX_TEXT_CHARS + " ký tự mỗi lần)."));
        }
        if (req.text().split("\\r?\\n").length > MAX_TEXT_LINES) {
            return ResponseEntity.badRequest().body(Map.of("error", "Văn bản quá nhiều dòng (tối đa " + MAX_TEXT_LINES + " dòng mỗi lần)."));
        }
        try {
            long start = System.currentTimeMillis();
            String src = (req.sourceLang() != null && !"auto".equalsIgnoreCase(req.sourceLang()))
                    ? LanguageDetector.normalize(req.sourceLang())
                    : LanguageDetector.detect(req.text(), "vi");
            String dst = (req.targetLang() != null && !"auto".equalsIgnoreCase(req.targetLang()))
                    ? LanguageDetector.normalize(req.targetLang())
                    : LanguageDetector.opposite(src);
            String tone = req.tone() != null ? req.tone() : "polite";
            DocumentTranslationService.TranslationSummary summary = documentService.translateDocument(
                    req.text().getBytes(StandardCharsets.UTF_8),
                    "paste.txt",
                    src,
                    dst,
                    req.glossary() != null ? req.glossary() : "",
                    tone);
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
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
        } catch (Exception e) {
            return ResponseEntity.internalServerError().body(Map.of("error", "Không thể dịch văn bản lúc này. Vui lòng thử lại."));
        }
    }

    @PostMapping("/api/documents/translate")
    @ResponseBody
    public ResponseEntity<?> translate(
            @RequestParam("file") MultipartFile file,
            @RequestParam(defaultValue = "vi") String sourceLang,
            @RequestParam(defaultValue = "ja") String targetLang,
            @RequestParam(defaultValue = "") String glossary,
            @RequestParam(defaultValue = "polite") String tone,
            HttpServletRequest httpReq) {
        if (!rateLimit.allow(httpReq.getRemoteAddr(), "translate-doc", 6)) {
            return ResponseEntity.status(HttpStatus.TOO_MANY_REQUESTS)
                    .body(Map.of("error", "Bạn gửi tài liệu quá nhanh, vui lòng thử lại sau 1 phút."));
        }
        try {
            DocumentTranslationService.TranslationSummary summary = documentService.translateDocument(
                    file.getBytes(),
                    file.getOriginalFilename(),
                    sourceLang,
                    targetLang,
                    glossary,
                    tone);
            return ResponseEntity.ok(summary);
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
        } catch (IOException e) {
            return ResponseEntity.badRequest().body(Map.of("error", "Không đọc được file tải lên. Hãy kiểm tra định dạng tệp hợp lệ."));
        } catch (RuntimeException e) {
            return ResponseEntity.badRequest().body(Map.of("error", "File tài liệu bị hỏng, có mật khẩu bảo vệ hoặc vượt giới hạn nén an toàn."));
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
