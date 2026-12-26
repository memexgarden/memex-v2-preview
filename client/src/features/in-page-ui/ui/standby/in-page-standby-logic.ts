import { Effect } from "effect";
import type { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import { Logic, type TaskState } from "@app/common/features/core/logic/logic";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { UserSettings } from "@app/common/features/users/types";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import type { KeyboardShortcutsServiceInterface } from "@/features/keyboard-shortcuts/types";
import type { RemoteClient } from "@/features/web-extension-rpc/utils/web-extension-rpc";
import type {
  InPageStandbyHandoff,
  InPageRpcErrorHandler,
  PageStandbySettings,
  PageStandbyStatus,
  StandbyTriggerHandoff,
} from "../../types";
import { pageNeedsUi } from "../../utils/page-needs-ui";
import { getLiveTextSelectionRange } from "../highlighting-tooltip/tooltip-visibility";
import { HeldKeyboardShortcuts } from "./held-keyboard-shortcuts";
import { StandbyActions, type ActionOptions } from "./standby-actions";
import { createStandbyModules } from "./standby-messages";
import { followStandbyPageInput } from "./standby-page-input";
import type { StandbyRpcTransport } from "./standby-rpc-transport";

/** Binds the shortcuts as the settings of the in-page UI do. */
interface StandbyShortcutBindings {
  /** Returns whether the page allows shortcuts, for the next call. */
  rebind(params: {
    deps: {
      browserLocation: { getCurrentUrl(): string };
      isPageReadyForStorageOps(): boolean;
      keyboardShortcuts: KeyboardShortcutsServiceInterface;
      events: Pick<EventEmitter<ExtUIEvent>, "emitDetached">;
    };
    prevState: UserSettings | undefined;
    prevShortcutsAllowed: boolean;
    nextState: UserSettings;
    getSettings(): UserSettings | undefined;
  }): boolean;
  unbind(
    keyboardShortcuts: KeyboardShortcutsServiceInterface,
    settings: UserSettings | undefined,
  ): void;
}

export interface InPageStandbyDeps {
  pageWindow: Window & typeof globalThis;
  transport: StandbyRpcTransport;
  bgModules: RemoteClient<BackgroundModuleRemoteInterfaces>;
  setRpcErrorHandler(handler: InPageRpcErrorHandler): void;
  keyboardShortcuts: KeyboardShortcutsServiceInterface;
  shortcutBindings: StandbyShortcutBindings;
  trigger: StandbyTriggerHandoff & { isPointerThere(): boolean };
  /** False after the browser replaced this version of the extension. */
  isExtensionConnected(): boolean;
  /** Resolves when the in-page UI started, or when somebody stopped it. */
  startUi(handoff: InPageStandbyHandoff): Promise<void>;
  /** Takes the standby off the page. */
  remove(): void;
}

/** Where the person used Memex, for what the standby has to tell them. */
export type StandbyNoticePlace = "trigger" | "corner" | DOMRect;

export interface InPageStandbyState {
  settings: PageStandbySettings | null;
  /** The corner button shows once Memex knows that the page is not saved. */
  isPageUnsaved: boolean;
  loadUiState: TaskState;
  loadUiError: string | null;
  /** Somebody used Memex, so a load has to show its progress. */
  isPersonWaiting: boolean;
  noticePlace: StandbyNoticePlace;
  /** The person used Memex after an update replaced this version. */
  isOutdated: boolean;
  isUiReady: boolean;
}

/**
 * Stands in for the in-page UI until the page or the person needs it. It
 * keeps what the person does while the UI loads, and gives it to the UI once.
 */
export class InPageStandbyLogic extends Logic<
  InPageStandbyDeps,
  InPageStandbyState
> {
  private readonly planRequest = new LatestRequest(() => this.signal);
  private readonly statusRequest = new LatestRequest(() => this.signal);
  private readonly actions = new StandbyActions(this.deps.pageWindow);
  private pageStatus: Promise<PageStandbyStatus> | null = null;
  private pageContentId: string | null = null;
  private userId: string | null = null;
  private pageUrl = "";
  private lastKeyDown: KeyboardEvent | null = null;
  private stopPageInput: (() => void) | null = null;
  private disconnect: (() => void) | null = null;
  private boundShortcuts: UserSettings | undefined;
  private areShortcutsAllowed = false;
  private hasSelectionAction = false;
  private wasSelectionUsed = false;
  private closedNotice: "outdated" | "load-error" | null = null;
  private retryCount = 0;

  constructor(deps: InPageStandbyDeps) {
    super({
      deps,
      initialState: {
        settings: null,
        isPageUnsaved: false,
        loadUiState: "pristine",
        loadUiError: null,
        isPersonWaiting: false,
        noticePlace: "corner",
        isOutdated: false,
        isUiReady: false,
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    this.connect();
    this.stopPageInput = this.registerCleanup(
      followStandbyPageInput({
        pageWindow: this.deps.pageWindow,
        onKey: this.handleKey,
        onSelection: this.handleSelection,
        onAddressChange: () => this.checkPage(),
        onReturnToPage: () => this.readPlan(),
      }),
    );
    this.registerCleanup(() => this.disconnect?.());
    this.registerCleanup(() => {
      // The in-page UI owns them after it took over.
      if (this.state.isUiReady) return;
      this.deps.transport.destroy();
      void this.deps.keyboardShortcuts.cleanup();
    });
    this.checkPage();
    await this.deps.keyboardShortcuts.initialize();
  }

  /** The person pressed the corner button, or rests the pointer on it. */
  openActions = ({ byPointer = false } = {}): void => {
    const { retryCount } = this;
    this.useMemex("trigger", (events) => {
      // The pointer left the button for "Try again", so it cannot rest there.
      const isWanted =
        this.retryCount > retryCount || this.deps.trigger.isPointerThere();
      if (byPointer && !isWanted) return;
      events.emitDetached({ type: "sidebarOpen", mode: "ribbon" });
    });
  };

  /** The person brought the corner button up, or starts to press it. */
  prepareUi = (): void => {
    // The pointer is in the corner when it closes a notice there.
    if (this.closedNotice) return;
    if (this.state.loadUiState === "pristine") this.loadUi();
  };

  retry = (): void => {
    this.retryCount += 1;
    const { noticePlace } = this.state;
    this.setState({
      // The load that failed can be one that nobody waited for.
      isPersonWaiting: true,
      // The button hides when the pointer leaves it for the notice.
      noticePlace: noticePlace === "trigger" ? "corner" : noticePlace,
    });
    this.loadUi();
  };

  closeNotice = (): void => {
    this.closedNotice = this.state.isOutdated ? "outdated" : "load-error";
    this.actions.clear();
    this.hasSelectionAction = false;
    this.setState({
      isOutdated: false,
      isPersonWaiting: false,
      // A second start of the UI would remove the standby.
      loadUiState: this.isLoadingUi() ? this.state.loadUiState : "pristine",
      loadUiError: null,
    });
  };

  private connect(): void {
    const { bgModules, transport } = this.deps;
    this.disconnect?.();
    const modules = createStandbyModules(
      {
        auth: { setCurrentUserEntitlements: async () => undefined },
        lifecycle: {
          checkLoaded: async () => ({ status: "loaded" }),
          unload: async (options) => {
            if (options.canReinject) {
              this.deps.remove();
              return { status: "unloaded" };
            }
            // The in-page UI tells the person about the update when they use it.
            this.actions.add(
              () =>
                void transport.callOwnModule("lifecycle", "unload", [options]),
            );
            return { status: "unloaded" };
          },
        },
        navigation: { handleUrlChanged: async () => this.checkPage() },
      },
      this.callUi,
    );
    for (const [name, module] of Object.entries(modules)) {
      transport.register(name, module);
    }
    const stops = [
      bgModules.auth.events.listen((event) => {
        if (event.type !== "authStateChanged") return;
        if ((event.user?.id ?? null) === this.userId) this.readPlan();
        else this.checkPage({ again: true });
      }),
      bgModules.settings.events.listen((event) => {
        if (event.type === "uninstall") this.deps.remove();
        else this.readPlan();
      }),
      bgModules.pageInteractions.events.listen((event) => {
        if (
          (event.type === "entityCreated" || event.type === "entityUpdated") &&
          event.entity.external_id === this.pageContentId
        ) {
          // Saved from somewhere else, so the status that was read is old.
          this.pageStatus = null;
          this.loadUi();
        }
      }),
    ];
    this.disconnect = () => {
      for (const stop of stops) stop();
    };
  }

  /** Decides for the open page, once for each address. */
  private checkPage({ again = false } = {}): void {
    const { pageWindow } = this.deps;
    const url = pageWindow.location.href;
    if (this.isLoadingUi() || (url === this.pageUrl && !again)) return;
    // Nobody answers after an update, and the person hears of it at a use.
    if (!this.deps.isExtensionConnected()) return;
    this.pageUrl = url;
    this.pageContentId = null;
    this.setState({ isPageUnsaved: false });
    if (pageNeedsUi(pageWindow)) {
      this.loadUi();
      return;
    }
    this.readPlan();
    void runBoundaryEffect(this.readStatus(url));
  }

  private readPlan(): void {
    if (this.isLoadingUi() || !this.deps.isExtensionConnected()) return;
    const signal = this.planRequest.start();
    const read = Effect.tryPromise(() =>
      this.deps.bgModules({ signal }).inPageStandby.readPagePlan({
        url: this.deps.pageWindow.location.href,
      }),
    ).pipe(
      Effect.map((plan) => {
        if (signal.aborted) return;
        if (plan.kind === "load-ui") {
          this.loadUi();
          return;
        }
        const settings = plan.kind === "standby" ? plan.settings : null;
        this.userId = settings?.userId ?? null;
        this.setState({ settings });
        this.bindShortcuts();
      }),
      // The in-page UI reports and shows what fails.
      Effect.catch(() =>
        Effect.sync(() => {
          if (!signal.aborted) this.loadUi();
        }),
      ),
    );
    void runBoundaryEffect(read);
  }

  private readStatus(url: string): Effect.Effect<void> {
    const signal = this.statusRequest.start();
    const { inPageStandby, pageInteractions } = this.deps.bgModules({ signal });
    const read = Effect.tryPromise({
      try: () => inPageStandby.readPageStatus({ url }),
      catch: (error) => error,
    });
    const clearBadge = Effect.tryPromise(() =>
      pageInteractions.setBadgeText(""),
    ).pipe(Effect.ignore);
    const followStatus = Effect.suspend(() => {
      // An in-page UI that starts before the answer waits for the same read.
      const status = runBoundaryEffect(read);
      this.pageStatus = status;
      return Effect.tryPromise(() => status);
    }).pipe(
      Effect.map(({ externalId, status: { unsaved } }) => {
        if (signal.aborted) return;
        this.pageContentId = externalId;
        if (unsaved) this.setState({ isPageUnsaved: true });
        else this.loadUi();
      }),
      // The in-page UI takes over the failed status and tells the person.
      Effect.catch(() =>
        Effect.sync(() => {
          if (!signal.aborted) this.loadUi();
        }),
      ),
    );
    return Effect.all([followStatus, clearBadge], {
      concurrency: "unbounded",
      discard: true,
    });
  }

  private isLoadingUi(): boolean {
    return this.state.isUiReady || this.state.loadUiState === "running";
  }

  private bindShortcuts(): void {
    const { settings } = this.state;
    const { keyboardShortcuts, pageWindow } = this.deps;
    if (!settings) {
      this.unbindShortcuts();
      return;
    }
    // The bindings read only the shortcuts of the settings.
    const nextState = { shortcuts: settings.shortcuts } as UserSettings;
    this.areShortcutsAllowed = this.deps.shortcutBindings.rebind({
      deps: {
        browserLocation: { getCurrentUrl: () => pageWindow.location.href },
        isPageReadyForStorageOps: () => true,
        keyboardShortcuts,
        events: { emitDetached: this.handleShortcut },
      },
      prevState: this.boundShortcuts,
      prevShortcutsAllowed: this.areShortcutsAllowed,
      nextState,
      getSettings: () => this.boundShortcuts,
    });
    this.boundShortcuts = nextState;
  }

  private unbindShortcuts(): void {
    if (this.areShortcutsAllowed) {
      this.deps.shortcutBindings.unbind(
        this.deps.keyboardShortcuts,
        this.boundShortcuts,
      );
    }
    this.boundShortcuts = undefined;
    this.areShortcutsAllowed = false;
  }

  private handleShortcut = (event: ExtUIEvent): void => {
    // The UI tells a second press with the modifier still down from a new one.
    if (!this.isLoadingUi() && this.lastKeyDown) this.addKey(this.lastKeyDown);
    const selection = getLiveTextSelectionRange(this.deps.pageWindow);
    this.useMemex(
      selection?.getBoundingClientRect() ?? "corner",
      (events) => events.emitDetached(event),
      { keepsSelection: true, onlyOnThisPage: true },
    );
  };

  private handleKey = (event: KeyboardEvent): void => {
    if (event.type === "keydown") this.lastKeyDown = event;
    if (this.isLoadingUi() && isModifierInput(event)) this.addKey(event);
  };

  private addKey(event: KeyboardEvent): void {
    this.actions.add((events) =>
      events.emitDetached({ type: "standbyInputReplayed", key: event }),
    );
  }

  private handleSelection = (range: Range, hasChanged: boolean): void => {
    if (
      !this.state.settings?.opensOnSelection ||
      (this.closedNotice === "outdated" && !this.deps.isExtensionConnected())
    ) {
      return;
    }
    // A click or a key on a notice does not use the selected text again.
    if (this.wasSelectionUsed && !hasChanged) return;
    this.wasSelectionUsed = true;
    if (this.hasSelectionAction) {
      this.loadUi();
      return;
    }
    this.hasSelectionAction = true;
    this.useMemex(range.getBoundingClientRect(), (events) =>
      events.emitDetached({ type: "standbyInputReplayed", key: null }),
    );
  };

  private callUi = (
    moduleName: string,
    methodName: string,
    args: unknown[],
  ): Promise<unknown> =>
    new Promise((resolve) => {
      this.useMemex(
        "corner",
        () =>
          resolve(
            this.deps.transport.callOwnModule(moduleName, methodName, args),
          ),
        { keepsSelection: true },
      );
    });

  private useMemex(
    noticePlace: StandbyNoticePlace,
    replay: (events: EventEmitter<ExtUIEvent>) => void,
    options?: ActionOptions,
  ): void {
    if (!this.state.isPersonWaiting) {
      this.setState({ isPersonWaiting: true, noticePlace });
    }
    this.actions.add(replay, options);
    this.loadUi();
  }

  private loadUi(): void {
    if (this.isLoadingUi()) return;
    if (!this.deps.isExtensionConnected()) {
      this.setState({ isOutdated: true });
      return;
    }
    void this.executeTask("loadUi", () => this.startUi());
  }

  private startUi(): Effect.Effect<void, unknown> {
    const { deps, signal } = this;
    const shortcuts = new HeldKeyboardShortcuts(deps.keyboardShortcuts);
    deps.transport.holdModules();
    return Effect.tryPromise({
      try: () =>
        deps.startUi({
          rpcTransport: deps.transport,
          setRpcErrorHandler: deps.setRpcErrorHandler,
          keyboardShortcuts: shortcuts,
          takePageStatus: this.takePageStatus,
          trigger: deps.trigger,
          handleUiReady: (events) => {
            if (!signal.aborted) this.handOver(events, shortcuts);
          },
        }),
      catch: (error) => error,
    }).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          if (signal.aborted) return;
          // Somebody stopped the UI while it started.
          if (!this.state.isUiReady) deps.remove();
        }),
      ),
      Effect.tapError(() =>
        Effect.sync(() => {
          // The stopped UI took the shared transport down with it.
          if (signal.aborted) return;
          deps.transport.destroy();
          this.pageStatus = null;
          this.connect();
        }),
      ),
    );
  }

  private takePageStatus: InPageStandbyHandoff["takePageStatus"] = async ({
    userId,
    externalId,
  }) => {
    const { pageStatus } = this;
    this.pageStatus = null;
    const read = await pageStatus;
    return read?.userId === userId && read.externalId === externalId
      ? read.status
      : undefined;
  };

  private handOver(
    events: EventEmitter<ExtUIEvent>,
    shortcuts: HeldKeyboardShortcuts,
  ): void {
    if (this.state.isUiReady) return;
    this.disconnect?.();
    this.disconnect = null;
    this.stopPageInput?.();
    this.unbindShortcuts();
    this.deps.transport.releaseModules();
    shortcuts.release();
    this.actions.replay(events);
    this.setState({ isUiReady: true });
  }
}

function isModifierInput(event: KeyboardEvent): boolean {
  return (
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    ["Alt", "Control", "Meta", "Shift"].includes(event.key)
  );
}
