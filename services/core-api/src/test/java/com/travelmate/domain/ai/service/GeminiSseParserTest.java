package com.travelmate.domain.ai.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class GeminiSseParserTest {

    private final GeminiSseParser parser = new GeminiSseParser(new ObjectMapper());

    @Test
    void extractsTextFromValidGeminiSseLine() {
        String line = "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"Xin chào \"},{\"text\":\"bạn!\"}],\"role\":\"model\"}}]}";

        assertThat(parser.extractTextFromSseLine(line)).contains("Xin chào bạn!");
    }

    @Test
    void ignoresDoneBlankAndNonDataLines() {
        assertThat(parser.extractTextFromSseLine(null)).isEmpty();
        assertThat(parser.extractTextFromSseLine("")).isEmpty();
        assertThat(parser.extractTextFromSseLine("event: message")).isEmpty();
        assertThat(parser.extractTextFromSseLine("data: [DONE]")).isEmpty();
        assertThat(parser.extractTextFromSseLine("data:   ")).isEmpty();
    }

    @Test
    void ignoresMalformedOrEmptyCandidatesJson() {
        assertThat(parser.extractTextFromSseLine("data: {not-valid-json")).isEmpty();
        assertThat(parser.extractTextFromSseLine("data: {\"candidates\":[]}")).isEmpty();
        assertThat(parser.extractTextFromSseLine("data: {\"candidates\":[{\"content\":{\"parts\":[]}}]}")).isEmpty();
    }

    @Test
    void formatsClientSsePayloads() {
        assertThat(parser.toClientTextPayload("Đà Lạt")).isEqualTo("{\"text\":\"Đà Lạt\"}");
        assertThat(parser.toClientErrorPayload("Quá tải")).isEqualTo("{\"error\":\"Quá tải\"}");
    }
}
