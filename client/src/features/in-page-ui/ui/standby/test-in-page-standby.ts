import { onTestFinished, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { SorensenKeyboardShortcutsService } from "@/features/keyboard-shortcuts/services/sorensen-keyboard-shortcuts-service";
import {
  rebindSettingsShortcuts,
  unbindSettingsShortcuts,
} from "@/features/settings/utils/settings-shortcut-bindings";
import { installFakeChromeRuntime } from "@/features/web-extension-rpc/utils/test-fixtures/chrome-ports";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import {
  createRpcClient,
  createRpcServer,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";
import type { InPageStandbyHandoff } from "../../types";
import { setupStandbyBackground } from "../../utils/test-standby-background";
import {
  InPageStandbyLogic,
  type InPageStandbyDeps,
} from "./in-page-standby-logic";
import { StandbyRpcTransport } from "./standby-rpc-transport";

export const PAGE_URL = "https://en.wikipedia.org/wiki/Hypertext";

const PAGE_GLOBALS = [
  "DOMRect",
  "Event",
  "HTMLElement",
  "KeyboardEvent",
  "MouseEvent",
  "MutationObserver",
  "Node",
  "Range",
] as const;

/** The page of the test account's browser becomes this website. */
function openPage(): void {
  (
    window as unknown as { happyDOM: { setURL(url: string): void } }
  ).happyDOM.setURL(PAGE_URL);
  for (const name of PAGE_GLOBALS) vi.stubGlobal(name, window[name]);
  // The test page has no layout.
  Range.prototype.getBoundingClientRect = () => new DOMRect(10, 20, 30, 10);
}

/**
 * A standby on the real background modules, their Storage and the test
 * database, with fakes for the corner button and for the start of the in-page
 * UI, which is a script that the browser loads.
 */
export async function setupStandby({
  prepare,
  shownTrigger,
}: {
  /** Runs before the standby starts. */
  prepare?: (
    app: Awaited<ReturnType<typeof setupStandbyBackground>>,
  ) => unknown;
  /** Replaces the fake corner button. */
  shownTrigger?: () => InPageStandbyDeps["trigger"];
} = {}) {
  const app = await setupStandbyBackground();
  openPage();
  await prepare?.(app);
  const background = new DirectRpcTransport();
  const stopServer = createRpcServer(background, {
    ...app.modules,
    inPageStandby: app.inPageStandby,
  });
  const bgModules =
    createRpcClient<BackgroundModuleRemoteInterfaces>(background);
  const { runtime } = installFakeChromeRuntime();
  Object.assign(app.webExtAPIs.runtime, runtime);
  vi.stubGlobal("chrome", app.webExtAPIs);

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
    release: vi.fn(() => ({ hasFocus: false, isSpaceDown: false })),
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
    trigger: shownTrigger?.() ?? trigger,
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
    stopServer();
    background.destroy();
  });
  await logic.initialize();

  const uiEvents = new EventEmitter<ExtUIEvent>();
  const received: ExtUIEvent[] = [];
  uiEvents.listen((event) => {
    received.push(event);
  });
  return {
    ...app,
    background,
    logic,
    /** How often the standby read the page from the database. */
    countStatusReads: () =>
      app.paths.filter((path) => path === "get_personal_page_status").length,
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
