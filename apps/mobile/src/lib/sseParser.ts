export type SseEvent =
  | { type: 'text'; text: string }
  | { type: 'error'; message: string }
  | { type: 'done' };

/**
 * Parses an incremental SSE buffer, emitting complete events and returning
 * any trailing incomplete line so chunked network reads remain lossless.
 */
export function parseSseBuffer(
  buffer: string,
  onEvent: (event: SseEvent) => void,
): string {
  const normalized = buffer.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const remainder = lines.pop() ?? '';

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line.startsWith('data:')) continue;

    const payload = line.slice('data:'.length).trim();
    if (!payload) continue;
    if (payload === '[DONE]') {
      onEvent({ type: 'done' });
      continue;
    }

    try {
      const parsed = JSON.parse(payload) as { text?: unknown; error?: unknown };
      if (typeof parsed.text === 'string' && parsed.text.length > 0) {
        onEvent({ type: 'text', text: parsed.text });
      } else if (typeof parsed.error === 'string' && parsed.error.length > 0) {
        onEvent({ type: 'error', message: parsed.error });
      }
    } catch {
      // Ignore malformed JSON chunks without breaking the stream.
    }
  }

  return remainder;
}
