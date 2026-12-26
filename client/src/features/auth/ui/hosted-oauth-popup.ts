import { Effect } from "effect";
import type { NavigateFunction } from "react-router-dom";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import { applyOAuthRelayProviderToken } from "../utils/oauth-relay-provider-token";

const POPUP_CLOSE_DELAY_MS = 1_000;
const SIGN_IN_LINK_WAIT_MS = 5_000;

export interface HostedOAuthTokenMessage {
  type: "MEMEX_AUTH_TOKEN";
  requestId: string;
  session: AuthSessionPayload;
}

function notifyHostedOAuthOpener(
  browserWindow: Window,
  message: HostedOAuthTokenMessage,
): void {
  const opener = browserWindow.opener as Window | null;
  if (!opener) return;
  opener.postMessage(message, browserWindow.location.origin);
  const extensionId =
    import.meta.env.VITE_EXTENSION_ID || "jafcdndekgfbdajgmkiogbjackacckdp";
  if (/^[a-p]{32}$/.test(extensionId)) {
    opener.postMessage(message, `chrome-extension://${extensionId}`);
  }
}

export function relaySessionToOpenerEffect({
  auth,
  browserWindow,
  errorHandling,
  navigate,
  requestId,
}: {
  auth: {
    refreshIdToken(): Promise<AuthSessionPayload>;
    waitForSync(): Promise<void>;
  };
  browserWindow: Window;
  errorHandling: Pick<
    OptionsContextType["bgModules"]["errorHandling"],
    "events"
  >;
  navigate: NavigateFunction;
  requestId: string;
}): Effect.Effect<void> {
  const report = (error: unknown, context: string) =>
    Effect.sync(() =>
      errorHandling.events.emitDetached({
        type: "captureError",
        error,
        options: { context, errorClass: "yellow" },
      }),
    );
  const sendSession = Effect.tryPromise({
    try: () => auth.refreshIdToken(),
    catch: (error) => error,
  }).pipe(
    // A sign-out during the read stops here, so the opener gets no session.
    Effect.flatMap((session) =>
      Effect.try({
        try: () =>
          notifyHostedOAuthOpener(browserWindow, {
            type: "MEMEX_AUTH_TOKEN",
            requestId,
            session: applyOAuthRelayProviderToken(session, requestId),
          }),
        catch: (error) => error,
      }),
    ),
    Effect.catch((error) => report(error, "web-app:relayAuthSession")),
  );
  // Without an opener, only the sign-in link gives the extension a session.
  const waitForLink = Effect.tryPromise(() => auth.waitForSync()).pipe(
    // The link reports its own failure.
    Effect.ignore,
    Effect.timeout(SIGN_IN_LINK_WAIT_MS),
    Effect.catch((error) =>
      report(error, "Sign-in window: wait for the extension sign-in link"),
    ),
  );
  // The window closes after a failure too, and the opener shows its message then.
  return (browserWindow.opener ? sendSession : waitForLink).pipe(
    Effect.andThen(Effect.sleep(POPUP_CLOSE_DELAY_MS)),
    Effect.andThen(
      Effect.sync(() => {
        browserWindow.close();
        // The browser keeps a tab that the person opened. Its page says so.
        if (browserWindow.closed) return;
        const { search } = browserWindow.location;
        void navigate(
          { search },
          { replace: true, state: { isSignedInTab: true } },
        );
      }),
    ),
  );
}

export function isTrustedHostedOAuthTokenMessage(params: {
  origin: string;
  source: unknown;
  data: unknown;
  expectedOrigin: string;
  expectedSource: unknown;
  expectedRequestId: string;
}): params is typeof params & { data: HostedOAuthTokenMessage } {
  if (
    params.origin !== params.expectedOrigin ||
    params.source !== params.expectedSource ||
    !isRecord(params.data)
  ) {
    return false;
  }

  return (
    params.data.type === "MEMEX_AUTH_TOKEN" &&
    params.data.requestId === params.expectedRequestId &&
    isRecord(params.data.session)
  );
}

export function replaceHostedOAuthPopup<T extends { close(): void }>(params: {
  current: T | null;
  next: T;
}): T {
  params.current?.close();
  return params.next;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
