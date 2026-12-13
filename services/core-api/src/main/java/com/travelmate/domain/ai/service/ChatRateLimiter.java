package com.travelmate.domain.ai.service;

import com.travelmate.common.exception.AppException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

@Component
public class ChatRateLimiter {

    private static final Duration WINDOW = Duration.ofMinutes(1);

    private final int maxRequestsPerMinute;
    private final Map<Long, Deque<Instant>> requestTimestamps = new ConcurrentHashMap<>();

    public ChatRateLimiter(@Value("${app.rate-limit.ai-chat:30}") int maxRequestsPerMinute) {
        this.maxRequestsPerMinute = Math.max(1, maxRequestsPerMinute);
    }

    public void checkAndConsume(Long userId) {
        checkAndConsume(userId, Instant.now());
    }

    public void checkAndConsume(Long userId, Instant now) {
        Deque<Instant> timestamps = requestTimestamps.computeIfAbsent(userId, id -> new ArrayDeque<>());
        Instant cutoff = now.minus(WINDOW);

        synchronized (timestamps) {
            while (!timestamps.isEmpty() && timestamps.peekFirst().isBefore(cutoff)) {
                timestamps.pollFirst();
            }
            if (timestamps.size() >= maxRequestsPerMinute) {
                throw new AppException(
                        "RATE_LIMIT_EXCEEDED",
                        "Bạn đang gửi tin nhắn quá nhanh. Vui lòng đợi một lát rồi thử lại.",
                        HttpStatus.TOO_MANY_REQUESTS
                );
            }
            timestamps.addLast(now);
        }
    }
}
