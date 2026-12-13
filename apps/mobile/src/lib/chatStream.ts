import { API_URL, getAccessToken, refreshAccessToken } from '@/lib/api';
import { parseSseBuffer } from '@/lib/sseParser';

export type StreamChatParams = {
  conversationId?: number | null;
  tripId?: number | null;
  message: string;
  signal?: AbortSignal;
};

export type StreamChatCallbacks = {
  onConversationId?: (id: number) => void;
  onDelta: (text: string) => void;
  onError: (friendlyMessage: string) => void;
  onDone: () => void;
};

const REQUEST_TIMEOUT_MS = 35_000;

function mapStatusToFriendlyError(status: number, serverMessage?: string): string {
  if (status === 401) return 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.';
  if (status === 403) return 'Bạn không có quyền truy cập dữ liệu chuyến đi này.';
  if (status === 429) return 'Bạn đang gửi quá nhanh. Vui lòng đợi một lát rồi thử lại nhé.';
  if (status === 400 || status === 422) return serverMessage || 'Tin nhắn không hợp lệ.';
  if (status >= 500) return 'Trợ lý AI đang bận hoặc bảo trì. Vui lòng thử lại sau.';
  return 'Không thể kết nối tới trợ lý AI. Vui lòng thử lại.';
}

async function readErrorMessage(response: Response): Promise<string | undefined> {
  try {
    const json = (await response.json()) as { message?: string; error?: { message?: string } };
    return json?.error?.message ?? json?.message;
  } catch {
    return undefined;
  }
}

function streamWithXhr(
  url: string,
  token: string | null,
  body: string,
  callbacks: StreamChatCallbacks,
  externalSignal?: AbortSignal,
): Promise<void> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    let seenLength = 0;
    let tailBuffer = '';
    let finished = false;
    let headerChecked = false;

    const cleanup = () => {
      externalSignal?.removeEventListener('abort', onAbort);
    };

    const finishDone = () => {
      if (finished) return;
      finished = true;
      cleanup();
      callbacks.onDone();
      resolve();
    };

    const finishError = (msg: string) => {
      if (finished) return;
      finished = true;
      cleanup();
      callbacks.onError(msg);
      resolve();
    };

    const onAbort = () => {
      xhr.abort();
      finishDone();
    };

    if (externalSignal?.aborted) {
      finishDone();
      return;
    }
    externalSignal?.addEventListener('abort', onAbort);

    xhr.open('POST', url, true);
    xhr.timeout = REQUEST_TIMEOUT_MS;
    xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.setRequestHeader('Accept', 'text/event-stream');
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);

    const processChunk = () => {
      if (!headerChecked && xhr.readyState >= 2) {
        headerChecked = true;
        const convHeader = xhr.getResponseHeader('X-Conversation-Id');
        const convId = convHeader ? Number(convHeader) : NaN;
        if (Number.isFinite(convId) && convId > 0) callbacks.onConversationId?.(convId);
      }

      if (xhr.status >= 400) return;

      const text = xhr.responseText ?? '';
      if (text.length > seenLength) {
        const chunk = text.slice(seenLength);
        seenLength = text.length;
        tailBuffer = parseSseBuffer(tailBuffer + chunk, (ev) => {
          if (ev.type === 'text') callbacks.onDelta(ev.text);
          else if (ev.type === 'error') finishError(ev.message);
          else if (ev.type === 'done') finishDone();
        });
      }
    };

    xhr.onprogress = processChunk;

    xhr.onload = () => {
      processChunk();
      if (xhr.status >= 400) {
        finishError(mapStatusToFriendlyError(xhr.status));
        return;
      }
      if (tailBuffer.trim()) {
        parseSseBuffer(`${tailBuffer}\n`, (ev) => {
          if (ev.type === 'text') callbacks.onDelta(ev.text);
          else if (ev.type === 'error') finishError(ev.message);
        });
      }
      finishDone();
    };

    xhr.ontimeout = () => {
      finishError('Trợ lý AI phản hồi quá lâu. Vui lòng thử lại sau giây lát nhé.');
    };

    xhr.onerror = () => {
      finishError('Mất kết nối mạng. Vui lòng kiểm tra Wi-Fi hoặc 4G rồi thử lại.');
    };

    xhr.send(body);
  });
}

export async function streamChat(
  params: StreamChatParams,
  callbacks: StreamChatCallbacks,
  retryOn401 = true,
): Promise<void> {
  const token = await getAccessToken();
  const payload = JSON.stringify({
    conversation_id: params.conversationId ?? null,
    trip_id: params.tripId ?? null,
    message: params.message,
  });

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  const forwardAbort = () => controller.abort();
  params.signal?.addEventListener('abort', forwardAbort);

  let response: Response;
  try {
    response = await fetch(`${API_URL}/api/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: payload,
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timeoutId);
    params.signal?.removeEventListener('abort', forwardAbort);
    if (params.signal?.aborted) {
      callbacks.onDone();
      return;
    }
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    callbacks.onError(
      isTimeout
        ? 'Trợ lý AI phản hồi quá lâu. Vui lòng thử lại sau giây lát nhé.'
        : 'Mất kết nối mạng. Vui lòng kiểm tra kết nối và thử lại.',
    );
    return;
  }

  if (response.status === 401 && retryOn401 && (await refreshAccessToken())) {
    clearTimeout(timeoutId);
    params.signal?.removeEventListener('abort', forwardAbort);
    return streamChat(params, callbacks, false);
  }

  if (!response.ok) {
    clearTimeout(timeoutId);
    params.signal?.removeEventListener('abort', forwardAbort);
    const serverMsg = await readErrorMessage(response);
    callbacks.onError(mapStatusToFriendlyError(response.status, serverMsg));
    return;
  }

  const convHeader = response.headers.get('X-Conversation-Id');
  const convId = convHeader ? Number(convHeader) : NaN;
  if (Number.isFinite(convId) && convId > 0) {
    callbacks.onConversationId?.(convId);
  }

  // Fallback for React Native environments without ReadableStream on fetch
  if (!response.body || typeof response.body.getReader !== 'function') {
    clearTimeout(timeoutId);
    params.signal?.removeEventListener('abort', forwardAbort);
    const nextToken = await getAccessToken();
    await streamWithXhr(`${API_URL}/api/chat`, nextToken, payload, callbacks, params.signal);
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let tailBuffer = '';
  let doneCalled = false;
  let errorCalled = false;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      const chunk = decoder.decode(value, { stream: true });
      tailBuffer = parseSseBuffer(tailBuffer + chunk, (ev) => {
        if (ev.type === 'text') {
          callbacks.onDelta(ev.text);
        } else if (ev.type === 'error') {
          errorCalled = true;
          callbacks.onError(ev.message);
        } else if (ev.type === 'done') {
          doneCalled = true;
        }
      });
    }

    if (tailBuffer.trim()) {
      parseSseBuffer(`${tailBuffer}\n`, (ev) => {
        if (ev.type === 'text') callbacks.onDelta(ev.text);
        else if (ev.type === 'error') {
          errorCalled = true;
          callbacks.onError(ev.message);
        }
      });
    }

    if (!errorCalled && !doneCalled) {
      callbacks.onDone();
    } else if (!errorCalled) {
      callbacks.onDone();
    }
  } catch (err) {
    if (params.signal?.aborted) {
      callbacks.onDone();
    } else {
      const isTimeout = err instanceof Error && err.name === 'AbortError';
      callbacks.onError(
        isTimeout
          ? 'Trợ lý AI phản hồi quá lâu. Vui lòng thử lại sau giây lát nhé.'
          : 'Kết nối bị gián đoạn khi đang nhận phản hồi. Vui lòng thử lại.',
      );
    }
  } finally {
    clearTimeout(timeoutId);
    params.signal?.removeEventListener('abort', forwardAbort);
  }
}
