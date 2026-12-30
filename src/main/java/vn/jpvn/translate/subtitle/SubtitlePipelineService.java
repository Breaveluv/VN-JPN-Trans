package vn.jpvn.translate.subtitle;

import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.stereotype.Service;
import vn.jpvn.translate.metrics.LatencyTracker;
import vn.jpvn.translate.room.RoomService;
import vn.jpvn.translate.speech.LanguageDetector;
import vn.jpvn.translate.speech.SpeechToTextService;
import vn.jpvn.translate.transcript.TranscriptService;
import vn.jpvn.translate.translation.GlossaryProcessor;
import vn.jpvn.translate.translation.TranslationService;

@Service
public class SubtitlePipelineService {

    private final SpeechToTextService speechToText;
    private final TranslationService translation;
    private final LatencyTracker latencyTracker;
    private final TranscriptService transcriptService;
    private final SimpMessagingTemplate messagingTemplate;

    public SubtitlePipelineService(
            SpeechToTextService speechToText,
            TranslationService translation,
            LatencyTracker latencyTracker,
            TranscriptService transcriptService,
            SimpMessagingTemplate messagingTemplate) {
        this.speechToText = speechToText;
        this.translation = translation;
        this.latencyTracker = latencyTracker;
        this.transcriptService = transcriptService;
        this.messagingTemplate = messagingTemplate;
    }

    public boolean isCloudAsrEnabled() {
        return speechToText.isCloudAsrConfigured();
    }

    public Optional<SubtitleEvent> processAudioChunk(
            String roomCode,
            byte[] audioBytes,
            String filename,
            String speaker,
            String langHint,
            String utteranceId) throws IOException {
        return processAudioChunk(roomCode, audioBytes, filename, speaker, langHint, null, "polite", "", utteranceId, List.of(), true);
    }

    public Optional<SubtitleEvent> processAudioChunk(
            String roomCode,
            byte[] audioBytes,
            String filename,
            String speaker,
            String langHint,
            String requestedTargetLang,
            String tone,
            String utteranceId) throws IOException {
        return processAudioChunk(roomCode, audioBytes, filename, speaker, langHint, requestedTargetLang, tone, "", utteranceId, List.of(), true);
    }

    public Optional<SubtitleEvent> processAudioChunk(
            String roomCode,
            byte[] audioBytes,
            String filename,
            String speaker,
            String langHint,
            String requestedTargetLang,
            String tone,
            String glossaryText,
            String utteranceId) throws IOException {
        return processAudioChunk(roomCode, audioBytes, filename, speaker, langHint, requestedTargetLang, tone, glossaryText, utteranceId, List.of(), true);
    }

    public Optional<SubtitleEvent> processAudioChunk(
            String roomCode,
            byte[] audioBytes,
            String filename,
            String speaker,
            String langHint,
            String requestedTargetLang,
            String tone,
            String glossaryText,
            String utteranceId,
            List<TranslationService.MemoryExample> memoryExamples,
            boolean allowMemoryShortCircuit) throws IOException {
        long start = System.currentTimeMillis();
        SpeechToTextService.TranscriptResult stt = speechToText.transcribe(audioBytes, filename, langHint);
        if (stt.text().isBlank()) {
            return Optional.empty();
        }
        return Optional.of(translateAndBroadcast(
                roomCode,
                stt.text(),
                stt.detectedLang(),
                langHint,
                requestedTargetLang,
                tone,
                glossaryText,
                speaker,
                utteranceId,
                false,
                memoryExamples,
                allowMemoryShortCircuit,
                stt.provider() + "+",
                start));
    }

    public Optional<SubtitleEvent> processUtterance(
            String roomCode,
            String text,
            String speaker,
            String langHint,
            boolean provisional,
            String utteranceId) {
        return processUtterance(roomCode, text, speaker, langHint, null, "polite", "", provisional, utteranceId, List.of(), true);
    }

    public Optional<SubtitleEvent> processUtterance(
            String roomCode,
            String text,
            String speaker,
            String langHint,
            String requestedTargetLang,
            boolean provisional,
            String utteranceId) {
        return processUtterance(roomCode, text, speaker, langHint, requestedTargetLang, "polite", "", provisional, utteranceId, List.of(), true);
    }

    public Optional<SubtitleEvent> processUtterance(
            String roomCode,
            String text,
            String speaker,
            String langHint,
            String requestedTargetLang,
            String tone,
            boolean provisional,
            String utteranceId) {
        return processUtterance(roomCode, text, speaker, langHint, requestedTargetLang, tone, "", provisional, utteranceId, List.of(), true);
    }

    public Optional<SubtitleEvent> processUtterance(
            String roomCode,
            String text,
            String speaker,
            String langHint,
            String requestedTargetLang,
            String tone,
            String glossaryText,
            boolean provisional,
            String utteranceId) {
        return processUtterance(roomCode, text, speaker, langHint, requestedTargetLang, tone, glossaryText, provisional, utteranceId, List.of(), true);
    }

    public Optional<SubtitleEvent> processUtterance(
            String roomCode,
            String text,
            String speaker,
            String langHint,
            String requestedTargetLang,
            String tone,
            String glossaryText,
            boolean provisional,
            String utteranceId,
            List<TranslationService.MemoryExample> memoryExamples,
            boolean allowMemoryShortCircuit) {
        if (text == null || text.isBlank()) {
            return Optional.empty();
        }
        long start = System.currentTimeMillis();
        String trimmed = text.trim();
        String detectedLang = LanguageDetector.detect(trimmed, langHint);
        return Optional.of(translateAndBroadcast(
                roomCode,
                trimmed,
                detectedLang,
                langHint,
                requestedTargetLang,
                tone,
                glossaryText,
                speaker,
                utteranceId,
                provisional,
                memoryExamples,
                allowMemoryShortCircuit,
                "",
                start));
    }

    private SubtitleEvent translateAndBroadcast(
            String roomCode,
            String text,
            String sourceLang,
            String langHint,
            String requestedTargetLang,
            String tone,
            String glossaryText,
            String speaker,
            String utteranceId,
            boolean provisional,
            List<TranslationService.MemoryExample> memoryExamples,
            boolean allowMemoryShortCircuit,
            String providerPrefix,
            long startMs) {
        String code = RoomService.normalize(roomCode);
        String rawId = utteranceId == null ? "" : utteranceId.trim();
        String id = rawId.isEmpty() ? UUID.randomUUID().toString() : (rawId.length() > 64 ? rawId.substring(0, 64) : rawId);
        String cleanSpeaker = sanitizeSpeaker(speaker);

        String targetLang = (requestedTargetLang != null && !requestedTargetLang.isBlank()
                && !LanguageDetector.normalize(requestedTargetLang).equals(sourceLang))
                ? LanguageDetector.normalize(requestedTargetLang)
                : LanguageDetector.opposite(sourceLang, langHint);

        Map<String, String> glossary = GlossaryProcessor.parse(glossaryText);
        TranslationService.TranslationOptions opts = buildRoomTranslationOptions(code, memoryExamples, allowMemoryShortCircuit);
        TranslationService.TranslationResult translated = translation.translateWithGlossary(
                text, sourceLang, targetLang, tone, glossary, opts);
        long totalLatencyMs = Math.max(1, System.currentTimeMillis() - startMs);

        latencyTracker.record(code, provisional, totalLatencyMs);

        SubtitleEvent event = new SubtitleEvent(
                id,
                code,
                cleanSpeaker,
                sourceLang,
                targetLang,
                text,
                translated.translatedText(),
                provisional,
                totalLatencyMs,
                providerPrefix + translated.provider(),
                SubtitleEvent.nowFormatted());

        broadcast(code, event);
        return event;
    }

    private static String sanitizeSpeaker(String raw) {
        if (raw == null || raw.isBlank()) return "Bạn";
        String clean = raw.replaceAll("[\\r\\n\\t\\p{Cntrl}]", " ").replaceAll("\\s+", " ").trim();
        if (clean.length() > 40) clean = clean.substring(0, 40);
        return clean.isEmpty() ? "Bạn" : clean;
    }

    private TranslationService.TranslationOptions buildRoomTranslationOptions(
            String code,
            List<TranslationService.MemoryExample> memoryExamples,
            boolean allowMemoryShortCircuit) {
        List<TranslationService.ContextTurn> turns = transcriptService.getRecentEntries(code, 5)
                .stream()
                .map(e -> new TranslationService.ContextTurn(e.speaker(), e.originalText(), e.translatedText()))
                .toList();
        return new TranslationService.TranslationOptions(
                turns,
                true,
                memoryExamples == null ? List.of() : memoryExamples,
                allowMemoryShortCircuit);
    }

    private void broadcast(String code, SubtitleEvent event) {
        // Gửi phụ đề WebSocket ngay để giữ độ trễ thấp, sau đó mới lưu bản ghi vào bộ nhớ / MongoDB
        messagingTemplate.convertAndSend("/topic/rooms/" + code + "/subtitles", event);
        if (!event.provisional()) {
            transcriptService.recordFinal(event);
        }
    }
}
