import { runBuiltInAiInWindow } from '../../src/providers/translation/builtin-ai';
import { validateHttpsUrl } from '../../src/providers/sanitize';
import type { RpcRequest } from '../../src/core/messaging';

let activeAudio: HTMLAudioElement | null = null;

chrome.runtime.onMessage.addListener((message: RpcRequest, _sender, sendResponse) => {
  if (message.type === 'OFFSCREEN_BUILTIN_AI') {
    void runBuiltInAiInWindow(message.payload)
      .then((res) => sendResponse(res))
      .catch((err) =>
        sendResponse({
          ok: false,
          errorCode: 'UNAVAILABLE',
          errorMessage: err instanceof Error ? err.message : String(err),
        }),
      );
    return true;
  }

  if (message.type === 'OFFSCREEN_PLAY_AUDIO') {
    const safeUrl = validateHttpsUrl(message.url);
    if (!safeUrl) {
      sendResponse({ ok: false });
      return false;
    }
    try {
      if (activeAudio) {
        activeAudio.pause();
        activeAudio = null;
      }
      const audio = new Audio(safeUrl);
      activeAudio = audio;
      void audio
        .play()
        .then(() => sendResponse({ ok: true }))
        .catch(() => sendResponse({ ok: false }));
      return true;
    } catch {
      sendResponse({ ok: false });
      return false;
    }
  }

  return false;
});
