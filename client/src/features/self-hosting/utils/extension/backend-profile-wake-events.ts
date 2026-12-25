import { MEMEX_EXTENSION_PAIRING_MESSAGE } from "@app/common/features/self-hosting/utils/pairing-protocol";
import {
  holdWakeEvent,
  holdWakeMessage,
} from "@/features/web-extension-api/utils/wake-event";
import { MEMEX_BACKEND_PROFILE_COMMAND } from "../backend-profile-command";
import { MEMEX_SERVER_UPDATE_NOTICE_MESSAGE } from "./server-update-messages";

const FAILED_START =
  "The Memex extension could not start. Reload it and try again.";

/**
 * The events of the backend profile runtime, which starts only after the active
 * profile is loaded. Call this in the first turn of the service worker.
 */
export function holdBackendProfileWakeEvents(
  browser: Pick<typeof chrome, "contextMenus" | "runtime">,
) {
  const { onMessage } = browser.runtime;
  const failedStartAnswer = { ok: false, error: FAILED_START };
  const updateNotice = holdWakeMessage({
    onMessage,
    type: MEMEX_SERVER_UPDATE_NOTICE_MESSAGE,
    failedStartAnswer,
  });
  const command = holdWakeMessage({
    onMessage,
    type: MEMEX_BACKEND_PROFILE_COMMAND,
    failedStartAnswer,
  });
  const pairing = holdWakeMessage({
    onMessage,
    type: MEMEX_EXTENSION_PAIRING_MESSAGE,
    failedStartAnswer: { status: "error", message: FAILED_START },
  });
  return {
    contextMenuClicked: holdWakeEvent(browser.contextMenus.onClicked),
    updateNotice,
    command,
    pairing,
    failStart: () =>
      [updateNotice, command, pairing].forEach((held) => held.failStart()),
  };
}

export type BackendProfileWakeEvents = ReturnType<
  typeof holdBackendProfileWakeEvents
>;
