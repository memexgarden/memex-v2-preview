import { onTestFinished, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { SETTINGS_CONFIG } from "@app/common/features/users/types";
import type { UserSettings } from "@app/common/features/users/types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { SorensenKeyboardShortcutsService } from "@/features/keyboard-shortcuts/services/sorensen-keyboard-shortcuts-service";
import {
  rebindSettingsShortcuts,
  unbindSettingsShortcuts,
} from "@/features/settings/utils/settings-shortcut-bindings";
import { installFakeChromeRuntime } from "@/features/web-extension-rpc/utils/test-fixtures/chrome-ports";
import type {
  InPageStandbyHandoff,
  PageStandbyPlan,
  PageStandbyStatus,
} from "../../types";
import {
  InPageStandbyLogic,
  type InPageStandbyDeps,
} from "./in-page-standby-logic";
import { StandbyRpcTransport } from "./standby-rpc-transport";

export const USER_ID = "user-1";

const { shortcuts } = structuredClone(SETTINGS_CONFIG) as unknown as Pick<
  UserSettings,
  "shortcuts"
>;

export const STANDBY_PLAN: PageStandbyPlan = {
  kind: "standby",
  settings: {
    userId: USER_ID,
    theme: "system",
    trigger: { position: "bottom", size: "medium" },
    opensOnSelection: true,
    shortcuts,
  },
};

export const UNSAVED: PageStandbyStatus["status"] = {
  page: null,
  unsaved: true,
  noteCount: 0,
};

/**
 * A standby Logic with the real transport, shortcuts and event emitter, and
 * fakes for the background modules and for the start of the in-page UI.
 */
export async function setupStandby({
  readPagePlan = async () => STANDBY_PLAN,
  readStatus = async () => UNSAVED,
  shownTrigger,
}: {
  readPagePlan?: () => Promise<PageStandbyPlan>;
  readStatus?: () => Promise<PageStandbyStatus["status"]>;
  /** Replaces the fake corner button. */
  shownTrigger?: InPageStandbyDeps["trigger"];
} = {}) {
  installFakeChromeRuntime();
  // The test page has no layout.
  Range.prototype.getBoundingClientRect = () => new DOMRect(10, 20, 30, 10);

  const authEvents = new EventEmitter<{ type: string; user?: unknown }>();
  const settingsEvents = new EventEmitter<{ type: string }>();
  const pageEvents = new EventEmitter<{ type: string; entity?: unknown }>();
  const background = {
    auth: { events: authEvents },
    settings: { events: settingsEvents },
    pageInteractions: { events: pageEvents, setBadgeText: async () => {} },
    inPageStandby: {
      readPagePlan: vi.fn(readPagePlan),
      readPageStatus: vi.fn(async ({ url }: { url: string }) => ({
        userId: USER_ID,
        externalId: url,
        status: await readStatus(),
      })),
    },
  };
  const bgModules = Object.assign(
    () => background,
    background,
  ) as unknown as InPageStandbyDeps["bgModules"];

  const starts: {
    handoff: InPageStandbyHandoff;
    finish(): void;
    fail(error: Error): void;
  }[] = [];
  const transport = new StandbyRpcTransport({});
  const keyboardShortcuts = new SorensenKeyboardShortcutsService({ document });
  const remove = vi.fn();
  const trigger = {
    isRevealed: () => true,
    isPointerThere: vi.fn(() => true),
    release: vi.fn(),
  };
  let isConnected = true;
  const logic = new InPageStandbyLogic({
    pageWindow: window,
    transport,
    bgModules,
    setRpcErrorHandler: () => {},
    keyboardShortcuts,
    shortcutBindings: {
      rebind: rebindSettingsShortcuts,
      unbind: unbindSettingsShortcuts,
    },
    trigger: shownTrigger ?? trigger,
    isExtensionConnected: () => isConnected,
    startUi: (handoff) =>
      new Promise((resolve, reject) => {
        starts.push({ handoff, finish: resolve, fail: reject });
      }),
    remove,
  });
  onTestFinished(async () => {
    await logic.cleanup();
    await keyboardShortcuts.cleanup();
    window.getSelection()?.removeAllRanges();
    document.body.replaceChildren();
    window.history.replaceState(null, "", "/");
  });
  await logic.initialize();

  const uiEvents = new EventEmitter<ExtUIEvent>();
  const received: ExtUIEvent[] = [];
  uiEvents.listen((event) => {
    received.push(event);
  });
  return {
    logic,
    background,
    authEvents,
    settingsEvents,
    pageEvents,
    starts,
    transport,
    keyboardShortcuts,
    trigger,
    remove,
    received,
    disconnectExtension: () => {
      isConnected = false;
    },
    /** The start of the UI ended with a UI that handles its events. */
    showUi: (start = starts.at(-1)) => {
      if (!start) throw new Error("Nothing started the in-page UI");
      start.handoff.handleUiReady(uiEvents);
      start.finish();
    },
  };
}

export function selectText(text: string): void {
  const paragraph = document.createElement("p");
  paragraph.textContent = text;
  document.body.append(paragraph);
  window.getSelection()?.selectAllChildren(paragraph);
}

/** Presses the keys in order and releases them, as the browser reports it. */
export function pressKeys(...keys: { code: string; key: string }[]): void {
  const send = (type: string, { code, key }: { code: string; key: string }) => {
    const event = new KeyboardEvent(type, {
      code,
      key,
      altKey: true,
      bubbles: true,
      cancelable: true,
    });
    // The service accepts only the keys of the user, and a script cannot send one.
    Object.defineProperty(event, "isTrusted", { value: true });
    document.body.dispatchEvent(event);
  };
  for (const key of keys) send("keydown", key);
  for (const key of keys.toReversed()) send("keyup", key);
}

export const ALT = { code: "AltLeft", key: "Alt" };
export const S = { code: "KeyS", key: "s" };
