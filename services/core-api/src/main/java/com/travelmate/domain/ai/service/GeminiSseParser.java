package com.travelmate.domain.ai.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

import java.util.Map;
import java.util.Optional;

@Component
@RequiredArgsConstructor
public class GeminiSseParser {

    private final ObjectMapper objectMapper;

    /**
     * Parses a single SSE line from Gemini's streamGenerateContent?alt=sse endpoint.
     * Returns the extracted text delta if present, or empty for non-data / [DONE] / empty lines.
     */
    public Optional<String> extractTextFromSseLine(String line) {
        if (line == null) {
            return Optional.empty();
        }
        String trimmed = line.trim();
        if (!trimmed.startsWith("data:")) {
            return Optional.empty();
        }
        String payload = trimmed.substring("data:".length()).trim();
        if (payload.isEmpty() || "[DONE]".equals(payload)) {
            return Optional.empty();
        }
        return extractTextFromJson(payload);
    }

    /**
     * Extracts text from a Gemini GenerateContentResponse JSON chunk.
     */
    public Optional<String> extractTextFromJson(String json) {
        if (json == null || json.isBlank()) {
            return Optional.empty();
        }
        try {
            JsonNode root = objectMapper.readTree(json);
            JsonNode candidates = root.path("candidates");
            if (!candidates.isArray() || candidates.isEmpty()) {
                return Optional.empty();
            }
            StringBuilder sb = new StringBuilder();
            JsonNode parts = candidates.get(0).path("content").path("parts");
            if (parts.isArray()) {
                for (JsonNode part : parts) {
                    JsonNode textNode = part.path("text");
                    if (textNode.isTextual()) {
                        sb.append(textNode.asText());
                    }
                }
            }
            return sb.isEmpty() ? Optional.empty() : Optional.of(sb.toString());
        } catch (JsonProcessingException e) {
            return Optional.empty();
        }
    }

    public String toClientTextPayload(String text) {
        try {
            return objectMapper.writeValueAsString(Map.of("text", text));
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Failed to serialize SSE text payload", e);
        }
    }

    public String toClientErrorPayload(String message) {
        try {
            return objectMapper.writeValueAsString(Map.of("error", message));
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Failed to serialize SSE error payload", e);
        }
    }
}
