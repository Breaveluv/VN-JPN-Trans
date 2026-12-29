package vn.jpvn.translate.subtitle;

import java.io.IOException;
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
        return processAudioChunk(roomCode, audioBytes, filename, speaker, langHint, null, "polite", utteranceId);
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
        return processAudioChunk(roomCode, audioBytes, filename, speaker, langHint, requestedTargetLang, tone, "", utteranceId);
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
        long start = System.currentTimeMillis();
        String code = RoomService.normalize(roomCode);
        String id = (utteranceId == null || utteranceId.isBlank()) ? UUID.randomUUID().toString() : utteranceId;

        SpeechToTextService.TranscriptResult stt = speechToText.transcribe(audioBytes, filename, langHint);
        if (stt.text().isBlank()) {
            return Optional.empty();
        }

        String targetLang = (requestedTargetLang != null && !requestedTargetLang.isBlank()
                && !LanguageDetector.normalize(requestedTargetLang).equals(stt.detectedLang()))
                ? LanguageDetector.normalize(requestedTargetLang)
                : LanguageDetector.opposite(stt.detectedLang());
        Map<String, String> glossary = GlossaryProcessor.parse(glossaryText);
        TranslationService.TranslationOptions opts = buildRoomTranslationOptions(code);
        TranslationService.TranslationResult translated = translation.translateWithGlossary(
                stt.text(), stt.detectedLang(), targetLang, tone, glossary, opts);
        long totalLatencyMs = Math.max(1, System.currentTimeMillis() - start);

        latencyTracker.record(code, false, totalLatencyMs);

        SubtitleEvent event = new SubtitleEvent(
                id,
                code,
                (speaker == null || speaker.isBlank()) ? "Bạn" : speaker,
                stt.detectedLang(),
                targetLang,
                stt.text(),
                translated.translatedText(),
                false,
                totalLatencyMs,
                stt.provider() + "+" + translated.provider(),
                SubtitleEvent.nowFormatted());

        broadcast(code, event);
        return Optional.of(event);
    }

    public Optional<SubtitleEvent> processUtterance(
            String roomCode,
            String text,
            String speaker,
            String langHint,
            boolean provisional,
            String utteranceId) {
        return processUtterance(roomCode, text, speaker, langHint, null, provisional, utteranceId);
    }

    public Optional<SubtitleEvent> processUtterance(
            String roomCode,
            String text,
            String speaker,
            String langHint,
            String requestedTargetLang,
            boolean provisional,
            String utteranceId) {
        return processUtterance(roomCode, text, speaker, langHint, requestedTargetLang, "polite", provisional, utteranceId);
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
        return processUtterance(roomCode, text, speaker, langHint, requestedTargetLang, tone, "", provisional, utteranceId);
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
        if (text == null || text.isBlank()) {
            return Optional.empty();
        }
        long start = System.currentTimeMillis();
        String code = RoomService.normalize(roomCode);
        String id = (utteranceId == null || utteranceId.isBlank()) ? UUID.randomUUID().toString() : utteranceId;

        String detectedLang = LanguageDetector.detect(text, langHint);
        String targetLang = (requestedTargetLang != null && !requestedTargetLang.isBlank()
                && !LanguageDetector.normalize(requestedTargetLang).equals(detectedLang))
                ? LanguageDetector.normalize(requestedTargetLang)
                : LanguageDetector.opposite(detectedLang);
        Map<String, String> glossary = GlossaryProcessor.parse(glossaryText);
        TranslationService.TranslationOptions opts = buildRoomTranslationOptions(code);
        TranslationService.TranslationResult translated = translation.translateWithGlossary(
                text.trim(), detectedLang, targetLang, tone, glossary, opts);
        long totalLatencyMs = Math.max(1, System.currentTimeMillis() - start);

        latencyTracker.record(code, provisional, totalLatencyMs);

        SubtitleEvent event = new SubtitleEvent(
                id,
                code,
                (speaker == null || speaker.isBlank()) ? "Bạn" : speaker,
                detectedLang,
                targetLang,
                text.trim(),
                translated.translatedText(),
                provisional,
                totalLatencyMs,
                translated.provider(),
                SubtitleEvent.nowFormatted());

        broadcast(code, event);
        return Optional.of(event);
    }

    private TranslationService.TranslationOptions buildRoomTranslationOptions(String code) {
        java.util.List<TranslationService.ContextTurn> turns = transcriptService.getRecentEntries(code, 5)
                .stream()
                .map(e -> new TranslationService.ContextTurn(e.speaker(), e.originalText(), e.translatedText()))
                .toList();
        return new TranslationService.TranslationOptions(turns, true, java.util.List.of());
    }

    private void broadcast(String code, SubtitleEvent event) {
        // Gửi phụ đề WebSocket ngay để giữ độ trễ thấp, sau đó mới lưu bản ghi vào bộ nhớ / MongoDB
        messagingTemplate.convertAndSend("/topic/rooms/" + code + "/subtitles", event);
        if (!event.provisional()) {
            transcriptService.recordFinal(event);
        }
    }
}
