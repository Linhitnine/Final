package com.travelmate.domain.ai.controller;

import com.travelmate.common.response.ApiResponse;
import com.travelmate.domain.ai.dto.GeminiChatRequest;
import com.travelmate.domain.ai.service.AIProxyService;
import com.travelmate.domain.ai.service.GeminiChatService;
import com.travelmate.security.SecurityUtils;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.util.Map;

@RestController
@RequestMapping("/api/chat")
@RequiredArgsConstructor
@Tag(name = "AI Streaming Chat", description = "Streaming chat với Gemini AI")
@SecurityRequirement(name = "bearerAuth")
public class StreamChatController {

    private final GeminiChatService geminiChatService;
    private final AIProxyService aiProxyService;
    private final SecurityUtils securityUtils;

    @PostMapping(produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    @Operation(summary = "Chat streaming SSE với Gemini AI")
    public ResponseEntity<SseEmitter> streamChat(@Valid @RequestBody GeminiChatRequest request) {
        var user = securityUtils.getCurrentUser();
        var prepared = geminiChatService.prepareChat(user, request);
        SseEmitter emitter = geminiChatService.startStream(prepared);

        return ResponseEntity.ok()
                .contentType(MediaType.TEXT_EVENT_STREAM)
                .header("X-Conversation-Id", String.valueOf(prepared.conversationId()))
                .header("Cache-Control", "no-cache")
                .header("X-Accel-Buffering", "no")
                .body(emitter);
    }

    @DeleteMapping("/conversations/{convId}")
    @Operation(summary = "Xóa cuộc hội thoại")
    public ResponseEntity<ApiResponse<Map<String, String>>> deleteConversation(@PathVariable Long convId) {
        var user = securityUtils.getCurrentUser();
        aiProxyService.deleteConversation(user, convId);
        return ResponseEntity.ok(ApiResponse.success(Map.of("message", "Đã xóa cuộc hội thoại")));
    }
}
