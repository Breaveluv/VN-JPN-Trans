package vn.jpvn.translate.config;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.stereotype.Component;

@Component
@ConfigurationProperties(prefix = "jpvn")
public class JpVnProperties {

    private final OpenAi openai = new OpenAi();
    private final Translation translation = new Translation();
    private final Daily daily = new Daily();

    public OpenAi getOpenai() {
        return openai;
    }

    public Translation getTranslation() {
        return translation;
    }

    public Daily getDaily() {
        return daily;
    }

    public boolean hasOpenAiKey() {
        return openai.apiKey != null && !openai.apiKey.isBlank();
    }

    public boolean hasDailyKey() {
        return daily.apiKey != null && !daily.apiKey.isBlank();
    }

    public static class OpenAi {
        private String apiKey = "";
        private String baseUrl = "https://api.openai.com/v1";
        private String sttModel = "whisper-1";
        private String translateModel = "gpt-4o-mini";

        public String getApiKey() { return apiKey; }
        public void setApiKey(String apiKey) { this.apiKey = apiKey; }
        public String getBaseUrl() { return baseUrl; }
        public void setBaseUrl(String baseUrl) { this.baseUrl = baseUrl; }
        public String getSttModel() { return sttModel; }
        public void setSttModel(String sttModel) { this.sttModel = sttModel; }
        public String getTranslateModel() { return translateModel; }
        public void setTranslateModel(String translateModel) { this.translateModel = translateModel; }
    }

    public static class Translation {
        private boolean mymemoryEnabled = true;

        public boolean isMymemoryEnabled() { return mymemoryEnabled; }
        public void setMymemoryEnabled(boolean mymemoryEnabled) { this.mymemoryEnabled = mymemoryEnabled; }
    }

    public static class Daily {
        private String apiKey = "";
        private String apiUrl = "https://api.daily.co/v1";

        public String getApiKey() { return apiKey; }
        public void setApiKey(String apiKey) { this.apiKey = apiKey; }
        public String getApiUrl() { return apiUrl; }
        public void setApiUrl(String apiUrl) { this.apiUrl = apiUrl; }
    }
}
