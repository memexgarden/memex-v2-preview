import { Effect } from "effect";
import { waitForTabLoad } from "@/features/web-extension-api/utils/tab-load";
import { listenForMessages } from "@/features/web-extension-api/utils/wake-event";
import type { WakeEvents } from "@/features/core/live/background-worker/wake-events";
import { SUBSTACK_IMPORT_START_MESSAGE_TYPE } from "../utils/messages";
import type { SubstackImportBrowserServiceInterface } from "./types";

const POPUP_LOAD_TIMEOUT_MS = 30_000;

const request = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

export class SubstackImportBrowserService implements SubstackImportBrowserServiceInterface {
  constructor(
    private readonly deps: {
      webExtension: Pick<
        typeof chrome,
        "runtime" | "permissions" | "windows" | "tabs" | "scripting"
      >;
      wakeMessages?: WakeEvents["messages"];
      isTrustedSender: (sender: chrome.runtime.MessageSender) => boolean;
    },
  ) {}

  listenForStartImport(
    listener: Parameters<
      SubstackImportBrowserServiceInterface["listenForStartImport"]
    >[0],
  ): () => void {
    const { runtime } = this.deps.webExtension;
    const onMessage: Parameters<typeof runtime.onMessage.addListener>[0] = (
      message,
      sender,
      sendResponse,
    ) => {
      if (message?.type !== SUBSTACK_IMPORT_START_MESSAGE_TYPE) {
        return false;
      }
      if (!this.deps.isTrustedSender(sender)) {
        sendResponse({
          status: "error",
          message: "Sender is not a configured Memex instance",
        });
        return false;
      }
      return listener(message, sendResponse);
    };

    return listenForMessages({
      runtime,
      held: this.deps.wakeMessages,
      types: [SUBSTACK_IMPORT_START_MESSAGE_TYPE],
      listener: onMessage,
    });
  }

  hasHostPermission(origin: string): Promise<boolean> {
    return this.deps.webExtension.permissions.contains({
      origins: [origin],
    });
  }

  requestHostPermission(origin: string): Promise<boolean> {
    return this.deps.webExtension.permissions.request({ origins: [origin] });
  }

  extractHtmlFromPopup(url: string): Effect.Effect<string | null, unknown> {
    const { scripting, tabs, windows } = this.deps.webExtension;
    return Effect.acquireUseRelease(
      request(() =>
        windows.create({
          url,
          type: "popup",
          focused: false,
          width: 960,
          height: 900,
        }),
      ),
      (created) => {
        const tabId = created?.tabs?.[0]?.id;
        if (tabId == null) return Effect.succeed(null);

        return waitForTabLoad({ tabs, tabId }).pipe(
          // A page that still loads after this time can already have its text.
          Effect.timeoutOrElse({
            duration: POPUP_LOAD_TIMEOUT_MS,
            orElse: () => Effect.void,
          }),
          Effect.andThen(
            request(() =>
              scripting.executeScript({
                target: { tabId },
                func: () => document.documentElement.outerHTML,
              }),
            ),
          ),
          Effect.map(([result]) =>
            typeof result?.result === "string" ? result.result : null,
          ),
        );
      },
      (created) => {
        const windowId = created?.id;
        return windowId == null
          ? Effect.void
          : Effect.promise(() =>
              windows.remove(windowId).catch(() => undefined),
            );
      },
    );
  }
}
