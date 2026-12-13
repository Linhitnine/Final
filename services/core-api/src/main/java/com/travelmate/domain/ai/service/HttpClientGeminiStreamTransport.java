package com.travelmate.domain.ai.service;

import org.springframework.stereotype.Component;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.function.Consumer;
import java.util.stream.Stream;

@Component
public class HttpClientGeminiStreamTransport implements GeminiStreamTransport {

    private final HttpClient httpClient = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(10))
            .build();

    @Override
    public void streamGenerateContent(
            String apiKey,
            String model,
            String baseUrl,
            int timeoutSeconds,
            String requestBodyJson,
            Consumer<String> lineConsumer
    ) throws IOException, InterruptedException {
        String cleanBase = baseUrl.replaceAll("/+$", "");
        URI uri = URI.create(cleanBase + "/models/" + model + ":streamGenerateContent?alt=sse");

        HttpRequest request = HttpRequest.newBuilder(uri)
                .timeout(Duration.ofSeconds(Math.max(5, timeoutSeconds)))
                .header("Content-Type", "application/json")
                .header("x-goog-api-key", apiKey)
                .POST(HttpRequest.BodyPublishers.ofString(requestBodyJson, StandardCharsets.UTF_8))
                .build();

        HttpResponse<Stream<String>> response = httpClient.send(request, HttpResponse.BodyHandlers.ofLines());
        int status = response.statusCode();
        if (status < 200 || status >= 300) {
            try (Stream<String> body = response.body()) {
                body.limit(5).forEach(line -> {});
            }
            throw new UpstreamHttpException(status, "Gemini upstream returned HTTP " + status);
        }

        try (Stream<String> lines = response.body()) {
            lines.forEach(lineConsumer);
        }
    }
}
