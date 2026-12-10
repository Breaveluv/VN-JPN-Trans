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
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseBody;
import org.springframework.web.multipart.MultipartFile;
import vn.jpvn.translate.document.DocumentTranslationService;

@Controller
public class DocumentController {

    private final DocumentTranslationService documentService;

    public DocumentController(DocumentTranslationService documentService) {
        this.documentService = documentService;
    }

    /** Màn hình dịch tài liệu đối tác (F09) */
    @GetMapping("/documents")
    public String documentsPage() {
        return "documents";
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
