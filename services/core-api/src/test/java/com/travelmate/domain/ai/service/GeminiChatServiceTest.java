package com.travelmate.domain.ai.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.travelmate.common.enums.ActivityStatus;
import com.travelmate.common.enums.ActivityType;
import com.travelmate.common.enums.MessageRole;
import com.travelmate.common.enums.TravelStyle;
import com.travelmate.common.exception.AppException;
import com.travelmate.domain.ai.dto.GeminiChatRequest;
import com.travelmate.domain.ai.entity.ChatConversation;
import com.travelmate.domain.ai.entity.ChatMessage;
import com.travelmate.domain.ai.repository.AIGenerationLogRepository;
import com.travelmate.domain.ai.repository.ChatConversationRepository;
import com.travelmate.domain.ai.repository.ChatMessageRepository;
import com.travelmate.domain.itinerary.entity.Activity;
import com.travelmate.domain.itinerary.entity.ItineraryDay;
import com.travelmate.domain.itinerary.repository.ItineraryDayRepository;
import com.travelmate.domain.trip.entity.Trip;
import com.travelmate.domain.trip.repository.TripMemberRepository;
import com.travelmate.domain.trip.repository.TripRepository;
import com.travelmate.domain.user.entity.User;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.TransactionStatus;
import org.springframework.transaction.support.TransactionCallback;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.math.BigDecimal;
import java.net.http.HttpTimeoutException;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.Executor;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

class GeminiChatServiceTest {

    private final ObjectMapper objectMapper = new ObjectMapper();
    private final ChatConversationRepository conversationRepository = mock(ChatConversationRepository.class);
    private final ChatMessageRepository messageRepository = mock(ChatMessageRepository.class);
    private final AIGenerationLogRepository logRepository = mock(AIGenerationLogRepository.class);
    private final TripRepository tripRepository = mock(TripRepository.class);
    private final TripMemberRepository tripMemberRepository = mock(TripMemberRepository.class);
    private final ItineraryDayRepository itineraryDayRepository = mock(ItineraryDayRepository.class);
    private final GeminiSseParser sseParser = new GeminiSseParser(objectMapper);
    private final GeminiStreamTransport streamTransport = mock(GeminiStreamTransport.class);
    private final TransactionTemplate transactionTemplate = mock(TransactionTemplate.class);
    private final Executor directExecutor = Runnable::run;

    private ChatRateLimiter rateLimiter;
    private GeminiChatService service;

    @BeforeEach
    void setUp() {
        rateLimiter = new ChatRateLimiter(3);
        when(transactionTemplate.execute(any())).thenAnswer(inv -> {
            TransactionCallback<?> cb = inv.getArgument(0);
            return cb.doInTransaction(mock(TransactionStatus.class));
        });
        doAnswer(inv -> {
            java.util.function.Consumer<TransactionStatus> cb = inv.getArgument(0);
            cb.accept(mock(TransactionStatus.class));
            return null;
        }).when(transactionTemplate).executeWithoutResult(any());

        service = new GeminiChatService(
                conversationRepository,
                messageRepository,
                logRepository,
                tripRepository,
                tripMemberRepository,
                itineraryDayRepository,
                rateLimiter,
                sseParser,
                streamTransport,
                objectMapper,
                transactionTemplate,
                directExecutor
        );
        ReflectionTestUtils.setField(service, "geminiApiKey", "test-secret-key");
        ReflectionTestUtils.setField(service, "geminiModel", "gemini-2.5-flash");
        ReflectionTestUtils.setField(service, "geminiBaseUrl", "https://generativelanguage.googleapis.com/v1beta");
        ReflectionTestUtils.setField(service, "timeoutSeconds", 15);
    }

    @Test
    void rejectsUnauthenticatedUser() {
        assertThatThrownBy(() -> service.prepareChat(null, new GeminiChatRequest(null, null, "Gợi ý Đà Lạt")))
                .isInstanceOf(AppException.class)
                .satisfies(ex -> assertThat(((AppException) ex).getStatus()).isEqualTo(HttpStatus.UNAUTHORIZED));
    }

    @Test
    void rejectsNonMemberAccessingTrip() {
        User owner = User.builder().id(1L).build();
        User stranger = User.builder().id(99L).build();
        Trip trip = Trip.builder().id(10L).owner(owner).name("Đà Lạt").destination("Đà Lạt").build();

        when(tripRepository.findById(10L)).thenReturn(Optional.of(trip));
        when(tripMemberRepository.existsByTripIdAndUserId(10L, 99L)).thenReturn(false);

        assertThatThrownBy(() -> service.prepareChat(stranger, new GeminiChatRequest(null, 10L, "Lịch trình?")))
                .isInstanceOf(AppException.class)
                .satisfies(ex -> assertThat(((AppException) ex).getStatus()).isEqualTo(HttpStatus.FORBIDDEN));
    }

    @Test
    void rejectsNonOwnerAccessingConversation() {
        User owner = User.builder().id(1L).build();
        User other = User.builder().id(2L).build();
        ChatConversation conv = ChatConversation.builder().id(55L).user(owner).build();

        when(conversationRepository.findById(55L)).thenReturn(Optional.of(conv));

        assertThatThrownBy(() -> service.prepareChat(other, new GeminiChatRequest(55L, null, "Tiếp tục nhé")))
                .isInstanceOf(AppException.class)
                .satisfies(ex -> assertThat(((AppException) ex).getStatus()).isEqualTo(HttpStatus.FORBIDDEN));
    }

    @Test
    void rejectsRemovedMemberContinuingTripConversation() {
        User tripOwner = User.builder().id(1L).build();
        User convUser = User.builder().id(2L).build();
        Trip trip = Trip.builder().id(10L).owner(tripOwner).name("Huế").destination("Huế").build();
        ChatConversation conv = ChatConversation.builder().id(55L).user(convUser).trip(trip).build();

        when(conversationRepository.findById(55L)).thenReturn(Optional.of(conv));
        when(tripMemberRepository.existsByTripIdAndUserId(10L, 2L)).thenReturn(false);

        assertThatThrownBy(() -> service.prepareChat(convUser, new GeminiChatRequest(55L, null, "Ăn gì ở Huế?")))
                .isInstanceOf(AppException.class)
                .satisfies(ex -> assertThat(((AppException) ex).getStatus()).isEqualTo(HttpStatus.FORBIDDEN));
    }

    @Test
    void rejectsTooLongMessageAndEnforcesRateLimit() {
        User user = User.builder().id(7L).build();
        String tooLong = "a".repeat(2001);

        assertThatThrownBy(() -> service.prepareChat(user, new GeminiChatRequest(null, null, tooLong)))
                .isInstanceOf(AppException.class)
                .satisfies(ex -> assertThat(((AppException) ex).getStatus()).isEqualTo(HttpStatus.BAD_REQUEST));

        when(conversationRepository.save(any())).thenAnswer(inv -> {
            ChatConversation c = inv.getArgument(0);
            c.setId(1L);
            return c;
        });
        when(messageRepository.findTop20ByConversationIdOrderByCreatedAtDesc(1L)).thenReturn(List.of());

        service.prepareChat(user, new GeminiChatRequest(null, null, "msg 1"));
        service.prepareChat(user, new GeminiChatRequest(null, null, "msg 2"));
        service.prepareChat(user, new GeminiChatRequest(null, null, "msg 3"));

        assertThatThrownBy(() -> service.prepareChat(user, new GeminiChatRequest(null, null, "msg 4")))
                .isInstanceOf(AppException.class)
                .satisfies(ex -> assertThat(((AppException) ex).getStatus()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS));
    }

    @Test
    void includesTripActivitiesTravelStyleAndMax20HistoryMessages() throws Exception {
        User member = User.builder().id(5L).travelStyle(TravelStyle.ADVENTURE).build();
        User owner = User.builder().id(1L).build();
        Trip trip = Trip.builder()
                .id(20L)
                .owner(owner)
                .name("Khám phá Hà Giang")
                .destination("Hà Giang")
                .startDate(LocalDate.of(2026, 10, 1))
                .endDate(LocalDate.of(2026, 10, 3))
                .budget(new BigDecimal("4500000"))
                .numPeople(2)
                .travelStyle(TravelStyle.ADVENTURE)
                .build();

        Activity act = Activity.builder()
                .name("Đèo Mã Pí Lèng")
                .type(ActivityType.SIGHTSEEING)
                .status(ActivityStatus.PLANNED)
                .startTime(LocalTime.of(8, 30))
                .endTime(LocalTime.of(11, 0))
                .estimatedCost(new BigDecimal("150000"))
                .build();
        ItineraryDay day1 = ItineraryDay.builder()
                .dayNumber(1)
                .date(LocalDate.of(2026, 10, 1))
                .note("Ngày 1")
                .activities(List.of(act))
                .build();

        List<ChatMessage> dbRecentDesc = new ArrayList<>();
        for (int i = 20; i >= 1; i--) {
            dbRecentDesc.add(ChatMessage.builder()
                    .role(i % 2 == 0 ? MessageRole.ASSISTANT : MessageRole.USER)
                    .content("hist-" + i)
                    .build());
        }

        ChatConversation existingConv = ChatConversation.builder().id(88L).user(member).trip(trip).build();
        when(conversationRepository.findById(88L)).thenReturn(Optional.of(existingConv));
        when(tripMemberRepository.existsByTripIdAndUserId(20L, 5L)).thenReturn(true);
        when(messageRepository.findTop20ByConversationIdOrderByCreatedAtDesc(88L)).thenReturn(dbRecentDesc);
        when(itineraryDayRepository.findAllByTripIdOrderByDayNumberAsc(20L)).thenReturn(List.of(day1));

        GeminiChatService.PreparedChat prepared = service.prepareChat(
                member, new GeminiChatRequest(88L, 20L, "Gợi ý thêm quán ăn")
        );

        JsonNode root = objectMapper.readTree(prepared.requestBodyJson());
        String sysPrompt = root.path("systemInstruction").path("parts").get(0).path("text").asText();
        assertThat(sysPrompt).contains("ADVENTURE");
        assertThat(sysPrompt).contains("Hà Giang");
        assertThat(sysPrompt).contains("Đèo Mã Pí Lèng");
        assertThat(sysPrompt).contains("KHÔNG bịa đặt");

        JsonNode contents = root.path("contents");
        assertThat(contents).hasSize(21); // 20 history + 1 new user message
        assertThat(contents.get(0).path("role").asText()).isEqualTo("user");
        assertThat(contents.get(0).path("parts").get(0).path("text").asText()).isEqualTo("hist-1");
        assertThat(contents.get(19).path("role").asText()).isEqualTo("model");
        assertThat(contents.get(19).path("parts").get(0).path("text").asText()).isEqualTo("hist-20");
        assertThat(contents.get(20).path("parts").get(0).path("text").asText()).isEqualTo("Gợi ý thêm quán ăn");
    }

    @Test
    void streamsChunksAndPersistsAssistantMessage() throws Exception {
        User user = User.builder().id(3L).build();
        ChatConversation conv = ChatConversation.builder().id(42L).user(user).build();
        when(conversationRepository.findById(42L)).thenReturn(Optional.of(conv));

        doAnswer(inv -> {
            @SuppressWarnings("unchecked")
            java.util.function.Consumer<String> consumer = inv.getArgument(5);
            consumer.accept("data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"Chào \"}]}}]}");
            consumer.accept("data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"bạn!\"}]}}]}");
            consumer.accept("data: [DONE]");
            return null;
        }).when(streamTransport).streamGenerateContent(any(), any(), any(), anyInt(), any(), any());

        SseEmitter emitter = spy(new SseEmitter(10000L));
        service.streamInternal(new GeminiChatService.PreparedChat(42L, 3L, "{}"), emitter);

        verify(messageRepository).save(argThat(m ->
                m.getRole() == MessageRole.ASSISTANT && "Chào bạn!".equals(m.getContent())));
        verify(emitter).complete();
    }

    @Test
    void handlesUpstream429AndTimeoutWithoutLeakingDetails() throws Exception {
        User user = User.builder().id(3L).build();
        ChatConversation conv = ChatConversation.builder().id(42L).user(user).build();
        when(conversationRepository.findById(42L)).thenReturn(Optional.of(conv));

        doThrow(new GeminiStreamTransport.UpstreamHttpException(429, "Quota exceeded for key AIzaSecret"))
                .when(streamTransport).streamGenerateContent(any(), any(), any(), anyInt(), any(), any());

        SseEmitter emitter429 = spy(new SseEmitter(10000L));
        service.streamInternal(new GeminiChatService.PreparedChat(42L, 3L, "{}"), emitter429);
        verify(emitter429).complete();

        doThrow(new HttpTimeoutException("timed out"))
                .when(streamTransport).streamGenerateContent(any(), any(), any(), anyInt(), any(), any());

        SseEmitter emitterTimeout = spy(new SseEmitter(10000L));
        service.streamInternal(new GeminiChatService.PreparedChat(42L, 3L, "{}"), emitterTimeout);
        verify(emitterTimeout).complete();
    }
}
