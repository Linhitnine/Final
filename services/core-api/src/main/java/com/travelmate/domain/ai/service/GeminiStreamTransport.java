package com.travelmate.domain.ai.service;

import java.io.IOException;
import java.util.function.Consumer;

public interface GeminiStreamTransport {

    void streamGenerateContent(
            String apiKey,
            String model,
            String baseUrl,
            int timeoutSeconds,
            String requestBodyJson,
            Consumer<String> lineConsumer
    ) throws IOException, InterruptedException;

    class UpstreamHttpException extends IOException {
        private final int statusCode;

        public UpstreamHttpException(int statusCode, String message) {
            super(message);
            this.statusCode = statusCode;
        }

        public int getStatusCode() {
            return statusCode;
        }
    }
}
