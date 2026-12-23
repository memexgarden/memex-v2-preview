import { LogicPlugin } from "@app/common/features/core/logic/logic-plugin";
import {
  MOBILE_SIDEBAR_PANEL_MESSAGE_TYPE,
  MOBILE_SIDEBAR_READY_MESSAGE_TYPE,
  type MobileSidebarPanelMessage,
} from "@/features/mobile-browser/types";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import type {
  MobileSidebarLayout,
  MobileSidebarMessagingServiceInterface,
} from "../types";
import {
  COMMAND_SURFACE_LOADING_TIMEOUT_MS,
  COMMAND_SURFACE_TIMEOUT_MS,
} from "./logic-constants";

interface MobileSidebarPanelDeps {
  layout: MobileSidebarLayout;
  messaging: MobileSidebarMessagingServiceInterface;
  overlayStore: Pick<
    OptionsContextType["globalLogic"]["fullScreenOverlayStore"],
    "getSnapshot"
  >;
}

/**
 * The panel that the app shows for the sidebar view: which surface of the
 * sidebar shows, and the messages that open and close the panel for it.
 */
export class MobileSidebarPanelPlugin extends LogicPlugin<
  MobileSidebarPanelDeps,
  Record<string, never>
> {
  private surface: { isVisible: boolean; widthPx: number | null } = {
    isVisible: false,
    widthPx: null,
  };
  private lastMessage: string | null = null;
  /** The sidebar loads lazily; what the person asked for until it runs. */
  private isSidebarMounted = false;
  private pendingRequest: (() => void) | null = null;
  private commandSurfaceTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(deps: MobileSidebarPanelDeps) {
    super({ deps, initialState: {} });
  }

  protected async onInitialize(): Promise<void> {
    this.registerCleanup(() => {
      if (this.commandSurfaceTimer != null) {
        clearTimeout(this.commandSurfaceTimer);
      }
    });
  }

  /** Tells the app that the sidebar view listens now. */
  announceReady(): void {
    const readyMessage = { type: MOBILE_SIDEBAR_READY_MESSAGE_TYPE };
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- messaging.postMessage sends to the React Native WebView bridge and takes one message object with no targetOrigin
    this.deps.messaging.postMessage(readyMessage);
    // The side layout's width is known once the sidebar reports it.
    if (this.deps.layout === "overlay") {
      this.sync({ force: true });
    }
  }

  /** The sidebar reports whether one of its surfaces shows, and its width. */
  setSurface(surface: { isVisible: boolean; widthPx: number }): {
    becameVisible: boolean;
    isFirstWidth: boolean;
  } {
    const wasVisible = this.surface.isVisible;
    const hadWidth = this.surface.widthPx != null;
    this.surface = surface;
    if (!this.isSidebarMounted) {
      this.isSidebarMounted = true;
      const request = this.pendingRequest;
      this.pendingRequest = null;
      // After the sidebar's own listeners, which start in this commit.
      if (request) {
        setTimeout(request, 0);
      }
    }
    return {
      becameVisible: surface.isVisible && !wasVisible,
      isFirstWidth: !hadWidth,
    };
  }

  /** The latest request waits for the sidebar while it loads. */
  runWhenSidebarMounted(request: () => void): void {
    if (this.isSidebarMounted) {
      request();
      return;
    }
    this.pendingRequest = request;
  }

  /** Tells the app to show or hide the panel, with the view's layout. */
  sync(options?: { force?: boolean }): void {
    const { layout, messaging, overlayStore } = this.deps;
    if (layout === "side" && this.surface.widthPx == null) {
      return;
    }
    const isOpen = this.surface.isVisible || overlayStore.getSnapshot() != null;
    const message: MobileSidebarPanelMessage = {
      type: MOBILE_SIDEBAR_PANEL_MESSAGE_TYPE,
      request: isOpen ? "open" : "close",
      layout,
      ...(layout === "side"
        ? { sideWidthPx: this.surface.widthPx ?? undefined }
        : {}),
    };
    const serialized = JSON.stringify(message);
    if (!options?.force && serialized === this.lastMessage) {
      return;
    }
    this.lastMessage = serialized;
    if (isOpen && this.commandSurfaceTimer != null) {
      clearTimeout(this.commandSurfaceTimer);
      this.commandSurfaceTimer = null;
    }
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- messaging.postMessage sends to the React Native WebView bridge and takes one message object with no targetOrigin
    messaging.postMessage(message);
  }

  /**
   * The app opened the panel for a command. If no surface shows soon after,
   * the panel closes again, so it never covers the page empty.
   */
  expectCommandSurface(): void {
    if (this.commandSurfaceTimer != null) {
      clearTimeout(this.commandSurfaceTimer);
    }
    this.commandSurfaceTimer = setTimeout(
      () => {
        this.commandSurfaceTimer = null;
        this.sync({ force: true });
      },
      this.isSidebarMounted
        ? COMMAND_SURFACE_TIMEOUT_MS
        : COMMAND_SURFACE_LOADING_TIMEOUT_MS,
    );
  }
}
