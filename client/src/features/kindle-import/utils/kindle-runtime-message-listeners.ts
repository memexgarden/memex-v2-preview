import type { UpdateKindleImportSettingsInput } from "@app/common/features/books/types";
import {
  KINDLE_IMPORT_FORCE_SYNC_MESSAGE_TYPE,
  KINDLE_IMPORT_PERIOD_SELECTED_MESSAGE_TYPE,
  KINDLE_IMPORT_START_LOGIN_MESSAGE_TYPE,
  KINDLE_IMPORT_WINDOW_CONTEXT_MESSAGE_TYPE,
} from "./messages";
import type {
  KindleImportBackgroundState,
  KindleImportSyncInput,
} from "../logic/types";
import type {
  KindleImportBrowserServiceInterface,
  KindleMessageListener,
  RuntimeMessageListener,
} from "../services/types";
import { getKindleSyncNotice } from "./kindle-held-highlights";
import { DEFAULT_SYNCS_PER_DAY } from "./kindle-sync-schedule";

type KindleRuntimeMessageDeps = {
  browserService: Pick<
    KindleImportBrowserServiceInterface,
    "readWindowIsPopup"
  >;
  isCommandBridgeSender: (sender: chrome.runtime.MessageSender) => boolean;
  updateSettings: (input: UpdateKindleImportSettingsInput) => Promise<unknown>;
  manualSync: (
    input: KindleImportSyncInput,
  ) => Promise<KindleImportBackgroundState>;
  startLoginFlow: (input: {
    marketplaceDomain?: string;
    syncsPerDay?: number;
  }) => Promise<unknown>;
};

export function createSyncPopupMessageListener(
  deps: Pick<KindleRuntimeMessageDeps, "browserService" | "updateSettings">,
): KindleMessageListener {
  const listener: RuntimeMessageListener = (message, sender, sendResponse) => {
    if (message?.type === KINDLE_IMPORT_WINDOW_CONTEXT_MESSAGE_TYPE) {
      const willRespond = deps.browserService.readWindowIsPopup({
        windowId: sender.tab?.windowId,
        onResult: (isPopup) => sendResponse({ isPopup }),
      });
      if (!willRespond) {
        sendResponse({ isPopup: false });
      }
      return willRespond;
    }

    if (message?.type !== KINDLE_IMPORT_PERIOD_SELECTED_MESSAGE_TYPE) {
      return false;
    }

    void deps
      .updateSettings({
        enabled: true,
        resume: true,
        syncsPerDay:
          typeof message.syncsPerDay === "number"
            ? message.syncsPerDay
            : DEFAULT_SYNCS_PER_DAY,
      })
      .then(() => sendResponse({ status: "success" }))
      .catch((error) =>
        sendResponse({
          status: "error",
          message:
            error instanceof Error
              ? error.message
              : "Failed to save Kindle sync period",
        }),
      );
    return true;
  };
  return {
    types: [
      KINDLE_IMPORT_WINDOW_CONTEXT_MESSAGE_TYPE,
      KINDLE_IMPORT_PERIOD_SELECTED_MESSAGE_TYPE,
    ],
    listener,
  };
}

// Commands from a Memex web app page, relayed by the content script.
export function createCommandBridgeMessageListener(
  deps: Pick<
    KindleRuntimeMessageDeps,
    "isCommandBridgeSender" | "manualSync" | "startLoginFlow"
  >,
): KindleMessageListener {
  const listener: RuntimeMessageListener = (message, sender, sendResponse) => {
    if (
      message?.type !== KINDLE_IMPORT_FORCE_SYNC_MESSAGE_TYPE &&
      message?.type !== KINDLE_IMPORT_START_LOGIN_MESSAGE_TYPE
    ) {
      return false;
    }
    if (!deps.isCommandBridgeSender(sender)) {
      sendResponse({
        status: "error",
        message: "Sender is not a configured Memex instance",
      });
      return false;
    }
    if (message.type === KINDLE_IMPORT_FORCE_SYNC_MESSAGE_TYPE) {
      void deps
        .manualSync({
          marketplaceDomain:
            typeof message.marketplaceDomain === "string"
              ? message.marketplaceDomain
              : undefined,
        })
        .then(({ settings }) => {
          const message = getKindleSyncNotice(settings);
          sendResponse({ status: "success", ...(message && { message }) });
        })
        .catch((error) =>
          sendResponse({
            status: "error",
            message:
              error instanceof Error
                ? error.message
                : "Failed to sync Kindle highlights",
          }),
        );
      return true;
    }

    void deps
      .startLoginFlow({
        marketplaceDomain:
          typeof message.marketplaceDomain === "string"
            ? message.marketplaceDomain
            : undefined,
        syncsPerDay:
          typeof message.syncsPerDay === "number"
            ? message.syncsPerDay
            : DEFAULT_SYNCS_PER_DAY,
      })
      .then(() => sendResponse({ status: "success" }))
      .catch((error) =>
        sendResponse({
          status: "error",
          message:
            error instanceof Error
              ? error.message
              : "Failed to start Kindle login flow",
        }),
      );
    return true;
  };
  return {
    types: [
      KINDLE_IMPORT_FORCE_SYNC_MESSAGE_TYPE,
      KINDLE_IMPORT_START_LOGIN_MESSAGE_TYPE,
    ],
    listener,
  };
}
