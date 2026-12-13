package com.travelmate.domain.ai.dto;

import com.fasterxml.jackson.annotation.JsonAlias;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record GeminiChatRequest(
        @JsonAlias("conversation_id")
        Long conversationId,

        @JsonAlias("trip_id")
        Long tripId,

        @NotBlank(message = "Tin nhắn không được để trống")
        @Size(max = 2000, message = "Tin nhắn tối đa 2000 ký tự")
        String message
) {}
