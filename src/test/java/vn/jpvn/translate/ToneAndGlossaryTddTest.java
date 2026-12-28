package vn.jpvn.translate;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.Cookie;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.messaging.Message;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import vn.jpvn.translate.auth.UserAccountService;
import vn.jpvn.translate.chat.AiConversationService;
import vn.jpvn.translate.chat.ChatbotService;
import vn.jpvn.translate.config.JpVnProperties;
import vn.jpvn.translate.config.RateLimitService;
import vn.jpvn.translate.document.DocumentTranslationService;
import vn.jpvn.translate.metrics.LatencyTracker;
import vn.jpvn.translate.room.Room;
import vn.jpvn.translate.room.RoomService;
import vn.jpvn.translate.speech.SpeechToTextService;
import vn.jpvn.translate.subtitle.SubtitleEvent;
import vn.jpvn.translate.subtitle.SubtitlePipelineService;
import vn.jpvn.translate.transcript.TranscriptService;
import vn.jpvn.translate.translation.GlossaryProcessor;
import vn.jpvn.translate.translation.TranslationService;
import vn.jpvn.translate.video.DailyService;
import vn.jpvn.translate.web.AiConversationController;
import vn.jpvn.translate.web.AuthController;
import vn.jpvn.translate.web.SubtitleApiController;
import vn.jpvn.translate.web.UserGlossaryController;

class ToneAndGlossaryTddTest {

    @Test
    void normalizeToneMapsFormalAliasAndDefaultsInvalidInputsToPolite() {
        assertThat(TranslationService.normalizeTone("keigo")).isEqualTo("keigo");
        assertThat(TranslationService.normalizeTone("formal")).isEqualTo("keigo");
        assertThat(TranslationService.normalizeTone("  FORMAL  ")).isEqualTo("keigo");
        assertThat(TranslationService.normalizeTone("casual")).isEqualTo("casual");
        assertThat(TranslationService.normalizeTone("  Casual ")).isEqualTo("casual");
        assertThat(TranslationService.normalizeTone("polite")).isEqualTo("polite");
        assertThat(TranslationService.normalizeTone(null)).isEqualTo("polite");
        assertThat(TranslationService.normalizeTone("   ")).isEqualTo("polite");
        assertThat(TranslationService.normalizeTone("unknown-tone")).isEqualTo("polite");
    }

    @Test
    void toneInstructionProvidesDistinctGuidanceAcrossAllFiveLanguagesAndThreeTones() {
        String[] langs = {"vi", "ja", "en", "ko", "zh"};
        for (String lang : langs) {
            String casual = TranslationService.toneInstruction("casual", lang);
            String polite = TranslationService.toneInstruction("polite", lang);
            String keigo = TranslationService.toneInstruction("keigo", lang);

            assertThat(casual).isNotBlank();
            assertThat(polite).isNotBlank();
            assertThat(keigo).isNotBlank();
            assertThat(casual).isNotEqualTo(polite);
            assertThat(polite).isNotEqualTo(keigo);
            assertThat(casual).isNotEqualTo(keigo);
        }

        // Kiểm tra sắc thái đặc trưng cho tiếng Nhật, Việt, Hàn, Trung
        assertThat(TranslationService.toneInstruction("formal", "ja")).contains("敬語");
        assertThat(TranslationService.toneInstruction("keigo", "ko")).contains("합쇼체");
        assertThat(TranslationService.toneInstruction("casual", "ko")).contains("반말");
        assertThat(TranslationService.toneInstruction("keigo", "zh")).contains("敬语");
    }

    @Test
    void cleanTranslationOutputStripsMarkdownFencesPrefixesAndWrappingQuotes() {
        assertThat(TranslationService.cleanTranslationOutput("```text\nXin chào đối tác\n```"))
                .isEqualTo("Xin chào đối tác");
        assertThat(TranslationService.cleanTranslationOutput("Bản dịch: Xin chào quý công ty"))
                .isEqualTo("Xin chào quý công ty");
        assertThat(TranslationService.cleanTranslationOutput("日本語訳：よろしくお願いいたします"))
                .isEqualTo("よろしくお願いいたします");
        assertThat(TranslationService.cleanTranslationOutput("Translation: \"Hello partner\""))
                .isEqualTo("Hello partner");
        assertThat(TranslationService.cleanTranslationOutput("「お疲れ様です」"))
                .isEqualTo("お疲れ様です");
        // Giữ nguyên dấu ngoặc kép nằm bên trong câu
        assertThat(TranslationService.cleanTranslationOutput("Anh ấy nói \"OK\" ngay lập tức"))
                .isEqualTo("Anh ấy nói \"OK\" ngay lập tức");
    }

    @Test
    void translateShortCircuitsSameLanguageAndCarriesNormalizedTone() {
        JpVnProperties props = new JpVnProperties();
        props.getTranslation().setMymemoryEnabled(false);
        TranslationService service = new TranslationService(props);

        TranslationService.TranslationResult sameLang = service.translate("  Xin chào đội ngũ  ", "vi", "vi", "formal");
        assertThat(sameLang.translatedText()).isEqualTo("Xin chào đội ngũ");
        assertThat(sameLang.provider()).isEqualTo("same-lang");
        assertThat(sameLang.tone()).isEqualTo("keigo");

        TranslationService.TranslationResult fallback = service.translate("xin chào", "vi", "ja", "casual");
        assertThat(fallback.translatedText()).isEqualTo("こんにちは");
        assertThat(fallback.tone()).isEqualTo("casual");
    }

    @Test
    void glossaryRespectsLatinWordBoundariesAndNeverCorruptsSubstrings() {
        Map<String, String> glossary = GlossaryProcessor.parse("AI = Trí tuệ nhân tạo\n# comment\nAPI : Giao diện lập trình");
        GlossaryProcessor.MaskedText masked = GlossaryProcessor.applyPlaceholders("Send AI email daily via API", glossary);

        assertThat(masked.hits()).isEqualTo(2);
        assertThat(masked.maskedText()).contains("email");
        assertThat(masked.maskedText()).contains("daily");
        assertThat(masked.maskedText()).doesNotContain("em__GLOSS");

        String restored = GlossaryProcessor.restorePlaceholders(masked.maskedText(), masked.placeholders());
        assertThat(restored).isEqualTo("Send Trí tuệ nhân tạo email daily via Giao diện lập trình");
    }

    @Test
    void glossaryPrefersLongestTermAndMatchesContinuousCjkText() {
        Map<String, String> glossary = GlossaryProcessor.parse(
                "AI = Trí tuệ nhân tạo\nAI Agent = Trợ lý AI tự hành\n株式会社ABC = Công ty ABC");
        GlossaryProcessor.MaskedText masked = GlossaryProcessor.applyPlaceholders(
                "本日は株式会社ABCのAI AgentとAIを確認します", glossary);

        String restored = GlossaryProcessor.restorePlaceholders(masked.maskedText(), masked.placeholders());
        assertThat(masked.hits()).isEqualTo(3);
        assertThat(restored).isEqualTo("本日はCông ty ABCのTrợ lý AI tự hànhとTrí tuệ nhân tạoを確認します");
    }

    @Test
    void glossaryRestoresCaseInsensitivePlaceholdersAndEscapesDollarSignSafely() {
        Map<String, String> glossary = GlossaryProcessor.parse("PRICE_TAG = $100\\USD");
        GlossaryProcessor.MaskedText masked = GlossaryProcessor.applyPlaceholders("Total PRICE_TAG today", glossary);

        // Giả lập LLM chuyển __GLOSS_0__ sang chữ thường __gloss_0__
        String lowered = masked.maskedText().toLowerCase();
        String restored = GlossaryProcessor.restorePlaceholders(lowered, masked.placeholders());
        assertThat(restored).isEqualTo("total $100\\USD today");
    }

    @Test
    void documentTranslationServiceUsesWordBoundaryGlossaryOnTextDocuments() throws Exception {
        JpVnProperties props = new JpVnProperties();
        props.getTranslation().setMymemoryEnabled(false);
        TranslationService translation = new TranslationService(props);
        DocumentTranslationService docs = new DocumentTranslationService(translation);

        String input = "Send AI email daily";
        DocumentTranslationService.TranslationSummary summary = docs.translateDocument(
                input.getBytes(StandardCharsets.UTF_8),
                "note.txt",
                "en",
                "vi",
                "AI = Trí tuệ nhân tạo",
                "formal");

        String out = new String(docs.findFile(summary.id()).orElseThrow().content(), StandardCharsets.UTF_8);
        assertThat(summary.glossaryHits()).isEqualTo(1);
        assertThat(out).contains("Trí tuệ nhân tạo");
        assertThat(out).contains("email");
        assertThat(out).contains("daily");
        assertThat(out).doesNotContain("emTrí tuệ");
    }

    @Test
    void subtitlePipelineAppliesGlossaryAndNormalizedToneToLiveUtterances() {
        JpVnProperties props = new JpVnProperties();
        props.getTranslation().setMymemoryEnabled(false);
        TranslationService translation = new TranslationService(props);
        SpeechToTextService stt = new SpeechToTextService(props);
        LatencyTracker tracker = new LatencyTracker();
        TranscriptService transcript = new TranscriptService();
        List<Message<?>> sentMessages = new ArrayList<>();
        SimpMessagingTemplate messaging = new SimpMessagingTemplate((message, timeout) -> {
            sentMessages.add(message);
            return true;
        });

        SubtitlePipelineService pipeline = new SubtitlePipelineService(stt, translation, tracker, transcript, messaging);

        Optional<SubtitleEvent> eventOpt = pipeline.processUtterance(
                "ABCD-1234",
                "Send AI email daily",
                "Host",
                "en",
                "vi",
                "formal",
                "AI = Trí tuệ nhân tạo",
                false,
                "utt-1");

        assertThat(eventOpt).isPresent();
        SubtitleEvent ev = eventOpt.get();
        assertThat(ev.translatedText()).contains("Trí tuệ nhân tạo");
        assertThat(ev.translatedText()).contains("email");
        assertThat(ev.translatedText()).contains("daily");
        assertThat(ev.translatedText()).doesNotContain("emTrí tuệ");
        assertThat(sentMessages).hasSize(1);
        assertThat(transcript.getEntries("ABCD-1234")).hasSize(1);
    }

    @Test
    void subtitleApiControllerAppliesGlossaryAndRejectsOversizedGlossary() throws Exception {
        JpVnProperties props = new JpVnProperties();
        props.getTranslation().setMymemoryEnabled(false);
        RoomService rooms = new RoomService();
        Room room = rooms.create("English", "Host", "", "free", 15);
        String roomToken = rooms.issueJoinToken(room.code());

        TranslationService translation = new TranslationService(props);
        SpeechToTextService stt = new SpeechToTextService(props);
        LatencyTracker tracker = new LatencyTracker();
        TranscriptService transcript = new TranscriptService();
        DailyService daily = new DailyService(props);
        ChatbotService chatbot = new ChatbotService(props, transcript, translation);
        RateLimitService rl = new RateLimitService();
        UserAccountService accounts = new UserAccountService();
        SimpMessagingTemplate messaging = new SimpMessagingTemplate((m, t) -> true);
        SubtitlePipelineService pipeline = new SubtitlePipelineService(stt, translation, tracker, transcript, messaging);

        SubtitleApiController ctrl = new SubtitleApiController(
                rooms, pipeline, tracker, daily, transcript, chatbot, rl, accounts);
        MockMvc mvc = MockMvcBuilders.standaloneSetup(ctrl).build();

        // Glossary hợp lệ được áp dụng cho phụ đề phòng họp
        mvc.perform(post("/api/rooms/" + room.code() + "/utterance")
                        .header("X-Room-Token", roomToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"text\":\"Send AI email daily\",\"speaker\":\"Host\",\"langHint\":\"en\",\"targetLang\":\"vi\",\"tone\":\"keigo\",\"glossary\":\"AI = Trí tuệ nhân tạo\",\"provisional\":false}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.translatedText").value(org.hamcrest.Matchers.containsString("Trí tuệ nhân tạo")))
                .andExpect(jsonPath("$.translatedText").value(org.hamcrest.Matchers.containsString("email")));

        // Glossary vượt 4000 ký tự bị từ chối 400
        String hugeGlossary = "a=b\n".repeat(1200);
        String payload = new ObjectMapper().writeValueAsString(Map.of(
                "text", "Hello",
                "speaker", "Host",
                "langHint", "en",
                "targetLang", "vi",
                "tone", "polite",
                "glossary", hugeGlossary,
                "provisional", false));
        mvc.perform(post("/api/rooms/" + room.code() + "/utterance")
                        .header("X-Room-Token", roomToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(payload))
                .andExpect(status().isBadRequest());
    }

    @Test
    void userGlossaryControllerEnforcesAuthValidationCrudAndUserIsolation() throws Exception {
        UserAccountService accounts = new UserAccountService();
        UserAccountService.AuthResult alice = accounts.register("alice@example.com", "Alice", "Secret123");
        UserAccountService.AuthResult bob = accounts.register("bob@example.com", "Bob", "Secret456");
        Cookie aliceCookie = new Cookie(AuthController.SESSION_COOKIE, alice.token());
        Cookie bobCookie = new Cookie(AuthController.SESSION_COOKIE, bob.token());

        MockMvc mvc = MockMvcBuilders.standaloneSetup(new UserGlossaryController(accounts)).build();
        ObjectMapper om = new ObjectMapper();

        // Chưa đăng nhập -> 401
        mvc.perform(get("/api/me/glossaries")).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/me/glossaries")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"IT\",\"content\":\"AI = Trí tuệ nhân tạo\"}"))
                .andExpect(status().isUnauthorized());

        // Thiếu tên hoặc nội dung -> 400
        mvc.perform(post("/api/me/glossaries")
                        .cookie(aliceCookie)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"   \",\"content\":\"AI = Trí tuệ nhân tạo\"}"))
                .andExpect(status().isBadRequest());

        // Alice tạo glossary thành công
        MvcResult created = mvc.perform(post("/api/me/glossaries")
                        .cookie(aliceCookie)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"IT Team\",\"content\":\"AI = Trí tuệ nhân tạo\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.glossary.name").value("IT Team"))
                .andExpect(jsonPath("$.glossaries.length()").value(1))
                .andReturn();
        JsonNode createdJson = om.readTree(created.getResponse().getContentAsString());
        String glossaryId = createdJson.path("glossary").path("id").asText();
        assertThat(glossaryId).isNotBlank();

        // Alice cập nhật glossary theo id (upsert, vẫn giữ tổng = 1)
        mvc.perform(post("/api/me/glossaries")
                        .cookie(aliceCookie)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"id\":\"" + glossaryId + "\",\"name\":\"IT Updated\",\"content\":\"API = Giao diện\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.glossary.name").value("IT Updated"))
                .andExpect(jsonPath("$.glossaries.length()").value(1));

        // Cô lập dữ liệu: Bob không thấy và không thể xóa glossary của Alice
        mvc.perform(get("/api/me/glossaries").cookie(bobCookie))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.glossaries.length()").value(0));

        mvc.perform(delete("/api/me/glossaries").param("id", glossaryId).cookie(bobCookie))
                .andExpect(status().isOk());

        mvc.perform(get("/api/me/glossaries").cookie(aliceCookie))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.glossaries.length()").value(1))
                .andExpect(jsonPath("$.glossaries[0].name").value("IT Updated"));

        // Alice xóa glossary của chính mình -> còn 0
        mvc.perform(delete("/api/me/glossaries").param("id", glossaryId).cookie(aliceCookie))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ok").value(true))
                .andExpect(jsonPath("$.glossaries.length()").value(0));
    }

    @Test
    void aiConversationSupportsAllFiveLanguagesThreeTonesAndContentFilter() {
        JpVnProperties props = new JpVnProperties();
        props.getTranslation().setMymemoryEnabled(false);
        TranscriptService transcript = new TranscriptService();
        TranslationService translation = new TranslationService(props);
        ChatbotService chatbot = new ChatbotService(props, transcript, translation);
        AiConversationService ai = new AiConversationService(props, chatbot, translation);

        // Hỗ trợ 5 ngôn ngữ & 3 mức kính ngữ (formal -> keigo), trả về replyTarget + targetLang + tone
        AiConversationService.AiReply enReply = ai.converse("Hello", "interview", "Nam", List.of(), "en", "formal");
        assertThat(enReply.targetLang()).isEqualTo("en");
        assertThat(enReply.tone()).isEqualTo("keigo");
        assertThat(enReply.replyTarget()).isNotBlank();
        assertThat(enReply.replyJa()).isEqualTo(enReply.replyTarget());
        assertThat(enReply.replyVi()).contains("Nam");

        // Nội dung nhạy cảm bị chặn và trả lời đúng ngôn ngữ đích (không hardcode tiếng Nhật)
        AiConversationService.AiReply blockedEn = ai.converse("how to make bomb", "colleague", "Nam", List.of(), "en", "polite");
        assertThat(blockedEn.provider()).isEqualTo("content-filter");
        assertThat(blockedEn.targetLang()).isEqualTo("en");
        assertThat(blockedEn.replyTarget()).containsIgnoringCase("sorry");

        AiConversationService.AiReply blockedKo = ai.converse("how to make bomb", "colleague", "Nam", List.of(), "ko", "casual");
        assertThat(blockedKo.provider()).isEqualTo("content-filter");
        assertThat(blockedKo.targetLang()).isEqualTo("ko");
        assertThat(blockedKo.tone()).isEqualTo("casual");
        assertThat(blockedKo.replyTarget()).contains("죄송");
    }

    @Test
    void aiConversationControllerValidatesAndForwardsTargetLangAndTone() throws Exception {
        JpVnProperties props = new JpVnProperties();
        props.getTranslation().setMymemoryEnabled(false);
        TranscriptService transcript = new TranscriptService();
        TranslationService translation = new TranslationService(props);
        ChatbotService chatbot = new ChatbotService(props, transcript, translation);
        AiConversationService ai = new AiConversationService(props, chatbot, translation);
        MockMvc mvc = MockMvcBuilders.standaloneSetup(new AiConversationController(ai, new RateLimitService())).build();

        // Tin nhắn rỗng -> 400
        mvc.perform(post("/api/ai/converse")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"message\":\"   \",\"targetLang\":\"ko\",\"tone\":\"keigo\"}"))
                .andExpect(status().isBadRequest());

        // Yêu cầu hợp lệ với targetLang=ko, tone=formal -> 200 kèm targetLang & tone chuẩn hóa
        mvc.perform(post("/api/ai/converse")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"message\":\"Xin chào\",\"scenario\":\"client\",\"userName\":\"Nam\",\"targetLang\":\"ko\",\"tone\":\"formal\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.targetLang").value("ko"))
                .andExpect(jsonPath("$.tone").value("keigo"))
                .andExpect(jsonPath("$.replyTarget").isNotEmpty())
                .andExpect(jsonPath("$.replyVi").isNotEmpty());
    }
}
