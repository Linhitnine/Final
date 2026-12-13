import { Ionicons } from '@expo/vector-icons';
import { usePathname } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { palette, radii, shadows } from '@/constants/design';
import { useSession } from '@/context/SessionContext';
import { useTravel } from '@/context/TravelContext';
import { apiRequest } from '@/lib/api';
import { streamChat } from '@/lib/chatStream';

type ChatBubble = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  streaming?: boolean;
  isError?: boolean;
};

const QUICK_PROMPTS = [
  'Gợi ý món ngon địa phương',
  'Lịch trình hôm nay nên đi đâu?',
  'Mẹo tiết kiệm chi phí',
  'Cần chuẩn bị gì cho chuyến đi?',
];

function TypingDots() {
  const anim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(anim, { toValue: 1, duration: 500, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        Animated.timing(anim, { toValue: 0, duration: 500, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [anim]);

  return (
    <View style={styles.typingRow}>
      {[0, 1, 2].map((idx) => (
        <Animated.View
          key={idx}
          style={[
            styles.typingDot,
            {
              opacity: anim.interpolate({
                inputRange: [0, 1],
                outputRange: idx === 1 ? [0.35, 1] : [1, 0.35],
              }),
            },
          ]}
        />
      ))}
      <Text style={styles.typingLabel}>Đang trả lời...</Text>
    </View>
  );
}

export function FloatingChatWidget() {
  const { signedIn } = useSession();
  const { activeTrip } = useTravel();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();

  const [open, setOpen] = useState(false);
  const [conversationId, setConversationId] = useState<number | null>(null);
  const [messages, setMessages] = useState<ChatBubble[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);

  const listRef = useRef<FlatList<ChatBubble>>(null);
  const abortRef = useRef<AbortController | null>(null);

  const welcomeMessage = useMemo<ChatBubble>(
    () => ({
      id: `welcome-${activeTrip?.id ?? 'general'}`,
      role: 'assistant',
      content: activeTrip
        ? `Xin chào! Mình là trợ lý TrekMate. Mình đã nắm thông tin chuyến “${activeTrip.name}” (${activeTrip.destination}). Bạn cần gợi ý gì cho chuyến đi này?`
        : 'Xin chào! Mình là trợ lý du lịch TrekMate. Bạn muốn hỏi về điểm đến, lịch trình hay ẩm thực ở đâu?',
    }),
    [activeTrip],
  );

  useEffect(() => {
    setConversationId(null);
    setMessages([welcomeMessage]);
  }, [welcomeMessage]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  if (!signedIn || pathname === '/ai') {
    return null;
  }

  const isWide = width >= 640;
  const panelWidth = isWide ? 390 : Math.max(290, width - 24);
  const panelHeight = isWide ? Math.min(560, height - 100) : Math.min(520, Math.max(360, height * 0.68));
  const fabBottom = (Platform.OS === 'web' ? 24 : 84) + insets.bottom;
  const panelBottom = (Platform.OS === 'web' ? 24 : 16) + insets.bottom;

  function scrollToBottom() {
    requestAnimationFrame(() => listRef.current?.scrollToEnd({ animated: true }));
  }

  async function handleSend(rawText = input) {
    const text = rawText.trim();
    if (!text || sending) return;

    const userMsg: ChatBubble = { id: `u-${Date.now()}`, role: 'user', content: text };
    const botId = `b-${Date.now()}`;
    const botPlaceholder: ChatBubble = { id: botId, role: 'assistant', content: '', streaming: true };

    setMessages((prev) => [...prev, userMsg, botPlaceholder]);
    setInput('');
    setSending(true);
    scrollToBottom();

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    await streamChat(
      {
        conversationId,
        tripId: activeTrip?.id ?? null,
        message: text,
        signal: controller.signal,
      },
      {
        onConversationId: (id) => setConversationId(id),
        onDelta: (delta) => {
          setMessages((prev) =>
            prev.map((m) => (m.id === botId ? { ...m, content: m.content + delta } : m)),
          );
          scrollToBottom();
        },
        onError: (friendlyMessage) => {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === botId
                ? {
                    ...m,
                    content: m.content ? `${m.content}\n\n${friendlyMessage}` : friendlyMessage,
                    streaming: false,
                    isError: true,
                  }
                : m,
            ),
          );
          setSending(false);
          scrollToBottom();
        },
        onDone: () => {
          setMessages((prev) =>
            prev.map((m) => (m.id === botId ? { ...m, streaming: false } : m)),
          );
          setSending(false);
          scrollToBottom();
        },
      },
    );
  }

  async function handleClearConversation() {
    abortRef.current?.abort();
    setSending(false);
    const prevId = conversationId;
    setConversationId(null);
    setMessages([welcomeMessage]);

    if (prevId != null) {
      try {
        await apiRequest(`/api/chat/conversations/${prevId}`, { method: 'DELETE' });
      } catch {
        // Local reset already succeeded; ignore transient delete errors.
      }
    }
  }

  if (!open) {
    return (
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityLabel="Mở trợ lý du lịch AI"
        style={({ pressed }) => [
          styles.fab,
          { bottom: fabBottom, right: isWide ? 24 : 16 },
          pressed && styles.fabPressed,
        ]}
      >
        <Ionicons name="chatbubble-ellipses" size={24} color={palette.white} />
      </Pressable>
    );
  }

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      pointerEvents="box-none"
      style={[styles.overlay, { bottom: panelBottom, right: isWide ? 24 : 12 }]}
    >
      <View style={[styles.panel, { width: panelWidth, height: panelHeight }]}>
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <View style={styles.botBadge}>
              <Ionicons name="sparkles" size={16} color={palette.forest} />
            </View>
            <View style={{ flexShrink: 1 }}>
              <Text style={styles.headerTitle}>Trợ lý TrekMate</Text>
              <Text style={styles.headerSub} numberOfLines={1}>
                {activeTrip ? `Chuyến: ${activeTrip.destination}` : 'Tư vấn du lịch tiếng Việt'}
              </Text>
            </View>
          </View>
          <View style={styles.headerActions}>
            <Pressable
              onPress={handleClearConversation}
              accessibilityLabel="Xóa hội thoại"
              style={styles.iconBtn}
            >
              <Ionicons name="trash-outline" size={18} color={palette.white} />
            </Pressable>
            <Pressable
              onPress={() => setOpen(false)}
              accessibilityLabel="Đóng khung chat"
              style={styles.iconBtn}
            >
              <Ionicons name="close" size={20} color={palette.white} />
            </Pressable>
          </View>
        </View>

        <FlatList
          ref={listRef}
          data={messages}
          keyExtractor={(item) => item.id}
          style={styles.messageList}
          contentContainerStyle={styles.messageListContent}
          onContentSizeChange={scrollToBottom}
          renderItem={({ item }) => {
            const isUser = item.role === 'user';
            return (
              <View style={[styles.bubbleRow, isUser ? styles.bubbleRowUser : styles.bubbleRowBot]}>
                <View
                  style={[
                    styles.bubble,
                    isUser ? styles.userBubble : styles.botBubble,
                    item.isError && styles.errorBubble,
                  ]}
                >
                  {item.streaming && !item.content ? (
                    <TypingDots />
                  ) : (
                    <Text style={[styles.bubbleText, isUser ? styles.userText : styles.botText]}>
                      {item.content}
                    </Text>
                  )}
                </View>
              </View>
            );
          }}
        />

        <View style={styles.promptsWrap}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.promptsRow}>
            {QUICK_PROMPTS.map((prompt) => (
              <Pressable
                key={prompt}
                disabled={sending}
                onPress={() => handleSend(prompt)}
                style={[styles.promptChip, sending && styles.disabledChip]}
              >
                <Text style={styles.promptText}>{prompt}</Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>

        <View style={styles.inputRow}>
          <TextInput
            value={input}
            onChangeText={setInput}
            placeholder="Hỏi lịch trình, quán ăn, chi phí..."
            placeholderTextColor={palette.muted}
            maxLength={2000}
            multiline
            onSubmitEditing={() => {
              if (Platform.OS === 'web') handleSend();
            }}
            style={styles.input}
          />
          <Pressable
            onPress={() => handleSend()}
            disabled={sending || !input.trim()}
            style={[styles.sendBtn, (sending || !input.trim()) && styles.sendBtnDisabled]}
          >
            <Ionicons name="send" size={16} color={palette.white} />
          </Pressable>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  fab: {
    position: 'absolute',
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: palette.forest,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 999,
    ...shadows.dark,
  },
  fabPressed: {
    transform: [{ scale: 0.95 }],
    opacity: 0.92,
  },
  overlay: {
    position: 'absolute',
    zIndex: 1000,
  },
  panel: {
    backgroundColor: palette.paper,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: palette.line,
    overflow: 'hidden',
    ...shadows.dark,
  },
  header: {
    backgroundColor: palette.forest,
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
    marginRight: 8,
  },
  botBadge: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: palette.limeSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    color: palette.white,
    fontSize: 15,
    fontWeight: '700',
  },
  headerSub: {
    color: 'rgba(255,255,255,0.85)',
    fontSize: 12,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  iconBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.14)',
  },
  messageList: {
    flex: 1,
    backgroundColor: palette.paper,
  },
  messageListContent: {
    padding: 12,
    gap: 10,
  },
  bubbleRow: {
    flexDirection: 'row',
  },
  bubbleRowUser: {
    justifyContent: 'flex-end',
  },
  bubbleRowBot: {
    justifyContent: 'flex-start',
  },
  bubble: {
    maxWidth: '84%',
    paddingHorizontal: 13,
    paddingVertical: 9,
    borderRadius: radii.md,
  },
  userBubble: {
    backgroundColor: palette.forest,
    borderBottomRightRadius: 4,
  },
  botBubble: {
    backgroundColor: palette.white,
    borderWidth: 1,
    borderColor: palette.line,
    borderBottomLeftRadius: 4,
  },
  errorBubble: {
    borderColor: palette.danger,
    backgroundColor: '#FFF5F3',
  },
  bubbleText: {
    fontSize: 14,
    lineHeight: 20,
  },
  userText: {
    color: palette.white,
  },
  botText: {
    color: palette.ink,
  },
  typingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 2,
  },
  typingDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: palette.forest,
  },
  typingLabel: {
    marginLeft: 4,
    fontSize: 12,
    color: palette.muted,
  },
  promptsWrap: {
    borderTopWidth: 1,
    borderTopColor: palette.line,
    backgroundColor: palette.white,
    paddingVertical: 8,
  },
  promptsRow: {
    paddingHorizontal: 10,
    gap: 8,
  },
  promptChip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: radii.pill,
    backgroundColor: palette.sage,
  },
  disabledChip: {
    opacity: 0.5,
  },
  promptText: {
    fontSize: 12,
    fontWeight: '600',
    color: palette.inkSoft,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    padding: 10,
    backgroundColor: palette.white,
    borderTopWidth: 1,
    borderTopColor: palette.line,
  },
  input: {
    flex: 1,
    minHeight: 38,
    maxHeight: 96,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radii.md,
    backgroundColor: palette.paper,
    color: palette.ink,
    fontSize: 14,
  },
  sendBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: palette.forest,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendBtnDisabled: {
    opacity: 0.45,
  },
});
