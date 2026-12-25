import { isExtensionCommandBridgeSender } from "@/features/web-extension-api/utils/command-bridge";
import type { ChatThread } from "@app/common/features/ai-chat/storage/types";
import { MEMEX_EXTENSION_COMMANDS } from "@app/common/features/web-extension-api/utils/command-bridge-protocol";
import type { PageRuntimeMessageListener } from "../services/types";
import type { PageInteractionsBackgroundDeps } from "./operation-context";

/** Commands from a Memex web app page, relayed by the content script. */
export function registerCommandBridgeListener({
  deps,
  openPageWithSidebar,
  openPageAndScrollToSelector,
}: {
  deps: PageInteractionsBackgroundDeps;
  openPageWithSidebar: (params: { url: string }) => Promise<void>;
  openPageAndScrollToSelector: (params: {
    contentId: string;
    selectorId: string;
    threadId?: ChatThread["id"];
  }) => Promise<void>;
}): () => void {
  const listener: PageRuntimeMessageListener = ({
    message,
    sender,
    sendResponse,
  }) => {
    if (
      message?.type === MEMEX_EXTENSION_COMMANDS.openPageAndScrollToSelector ||
      message?.type === MEMEX_EXTENSION_COMMANDS.openPageWithSidebar
    ) {
      if (
        !isExtensionCommandBridgeSender(sender, deps.browser.getRuntimeId())
      ) {
        sendResponse({
          status: "error",
          message: "Sender is not a configured Memex instance",
        });
        return false;
      }
      const opening =
        message.type === MEMEX_EXTENSION_COMMANDS.openPageWithSidebar
          ? openPageWithSidebar({
              url: message.url,
            })
          : openPageAndScrollToSelector({
              contentId: message.contentId,
              selectorId: message.selectorId,
              threadId: message.threadId,
            });
      opening
        .then(() => sendResponse({ status: "success" }))
        .catch((e) =>
          sendResponse({
            status: "error",
            message: e.message,
          }),
        );
      return true;
    }
  };
  return deps.browser.onRuntimeMessage({
    types: [
      MEMEX_EXTENSION_COMMANDS.openPageAndScrollToSelector,
      MEMEX_EXTENSION_COMMANDS.openPageWithSidebar,
    ],
    listener,
  });
}
