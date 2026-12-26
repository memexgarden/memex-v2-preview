import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type {
  AuthSessionPayload,
  OAuthProviderId,
} from "@app/common/features/auth/services/types";
import type { WebExtensionServiceInterface } from "@/features/web-extension-api/types";
import type { RuntimeConfig } from "@app/common/features/core/utils/runtime-config";
import type { OffscreenAuthResponseMessage } from "../logic/types";
import { isEmulator } from "@/features/core/utils/env";
import { resolveMemexApiUrl } from "@app/common/features/core/utils/public-endpoints";
let cancelActiveAuth: (() => void) | null = null;
function sendToBackground(
  webExtension: WebExtensionServiceInterface,
  message: OffscreenAuthResponseMessage,
  logger: LoggerServiceInterface,
): void {
  void webExtension
    .sendRuntimeMessage({
      message,
    })
    .catch((error: unknown) => {
      logger.error("Failed to send message to background", { error });
    });
}
export function startOffscreenAuth({
  requestId,
  provider,
  scopes,
  webExtension,
  runtimeConfig,
  logger,
}: {
  requestId: string;
  provider: OAuthProviderId;
  scopes: string | null;
  webExtension: WebExtensionServiceInterface;
  runtimeConfig: RuntimeConfig;
  logger: LoggerServiceInterface;
}): void {
  cancelActiveAuth?.();
  const useEmulator = isEmulator(runtimeConfig);
  const offscreenOAuthUrl = resolveMemexApiUrl(
    runtimeConfig.publicOrigin,
    "offscreen-oauth",
  );
  const iframeOrigin = new URL(offscreenOAuthUrl).origin;
  document.getElementById("memex-offscreen-oauth-iframe")?.remove();
  const iframe = document.createElement("iframe");
  iframe.id = "memex-offscreen-oauth-iframe";
  const emulatorParam = useEmulator ? "&emulator=true" : "";
  const scopesParam = scopes ? `&scopes=${encodeURIComponent(scopes)}` : "";
  iframe.src = `${offscreenOAuthUrl}?provider=${encodeURIComponent(provider)}${emulatorParam}${scopesParam}`;
  iframe.style.width = "1px";
  iframe.style.height = "1px";
  iframe.style.border = "0";
  let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
  const handleMessage = (event: MessageEvent) => {
    if (
      event.source !== iframe.contentWindow ||
      (event.origin !== iframeOrigin &&
        event.origin !== "*" &&
        event.origin !== "null")
    ) {
      return;
    }
    const data = event.data as
      | {
          type: "MEMEX_OFFSCREEN_OAUTH_RESULT";
          provider: OAuthProviderId;
          credential: AuthSessionPayload;
        }
      | {
          type: "MEMEX_OFFSCREEN_OAUTH_ERROR";
          provider: OAuthProviderId;
          error: {
            code?: string | null;
            message?: string | null;
          };
        }
      | undefined;
    if (
      data?.type !== "MEMEX_OFFSCREEN_OAUTH_RESULT" &&
      data?.type !== "MEMEX_OFFSCREEN_OAUTH_ERROR"
    ) {
      return;
    }
    cleanup();
    if (data.type === "MEMEX_OFFSCREEN_OAUTH_RESULT") {
      sendToBackground(
        webExtension,
        {
          type: "MEMEX_OFFSCREEN_AUTH_RESULT",
          requestId,
          provider: data.provider,
          credential: data.credential,
        },
        logger,
      );
      return;
    }
    sendToBackground(
      webExtension,
      {
        type: "MEMEX_OFFSCREEN_AUTH_ERROR",
        requestId,
        provider: data.provider || provider,
        error: data.error,
      },
      logger,
    );
  };
  const cleanup = () => {
    if (timeoutHandle) {
      clearTimeout(timeoutHandle);
    }
    window.removeEventListener("message", handleMessage);
    iframe.remove();
    if (cancelActiveAuth === cleanup) {
      cancelActiveAuth = null;
    }
  };
  cancelActiveAuth = cleanup;
  window.addEventListener("message", handleMessage);
  timeoutHandle = setTimeout(() => {
    cleanup();
    logger.warn("The page of the sign-in provider did not answer in time", {
      provider,
    });
    sendToBackground(
      webExtension,
      {
        type: "MEMEX_OFFSCREEN_AUTH_ERROR",
        requestId,
        provider,
        error: {},
      },
      logger,
    );
  }, 60000);
  document.documentElement.appendChild(iframe);
}
