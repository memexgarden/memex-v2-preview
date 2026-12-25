import { ConsoleLoggerService } from "@app/common/features/core/services/console-logger-service";
import { renderToString } from "katex";
import {
  MEMEX_OFFSCREEN_LATEX_RENDER,
  type LatexRenderResponseMessage,
  type OffscreenLatexRenderMessage,
} from "@/features/core/utils/latex-renderer/extension-messages";
import { startOffscreenAuth } from "@/features/auth/utils/offscreen-runtime";
import { WebExtensionService } from "@/features/web-extension-api/services/web-extension-service";
import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
import {
  MEMEX_OFFSCREEN_AUTH_START,
  type OffscreenAuthStartMessage,
  type OffscreenAuthStartResponse,
} from "@/features/auth/utils/offscreen-messages";

const runtimeConfig = createAppRuntimeConfig();
const logger = new ConsoleLoggerService({ minLevel: "debug" });

chrome.runtime.onMessage.addListener(
  (
    message: OffscreenAuthStartMessage,
    _sender,
    sendResponse: (response: OffscreenAuthStartResponse) => void,
  ) => {
    if (message?.type !== MEMEX_OFFSCREEN_AUTH_START) {
      return false;
    }
    try {
      startOffscreenAuth({
        requestId: message.requestId,
        provider: message.provider,
        scopes: message.scopes ?? null,
        webExtension: new WebExtensionService({ runtime: chrome.runtime }),
        runtimeConfig,
        logger,
      });
      sendResponse({ ok: true });
    } catch (error) {
      sendResponse({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    return false;
  },
);

chrome.runtime.onMessage.addListener(
  (
    message: OffscreenLatexRenderMessage,
    _sender,
    sendResponse: (response: LatexRenderResponseMessage) => void,
  ) => {
    if (message?.type !== MEMEX_OFFSCREEN_LATEX_RENDER) {
      return false;
    }

    try {
      sendResponse({
        type: "MEMEX_LATEX_RENDER_RESPONSE",
        requestId: message.requestId,
        html: renderToString(message.latex, message.options),
      });
    } catch (error) {
      sendResponse({
        type: "MEMEX_LATEX_RENDER_ERROR",
        requestId: message.requestId,
        error: error instanceof Error ? error.message : String(error),
      });
    }

    return false;
  },
);
