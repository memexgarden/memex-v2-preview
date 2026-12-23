import { Logic } from "@app/common/features/core/logic/logic";
import type { OptionsContextType } from "@/features/core/live/options-script/types";

/** Tells the native shell of the mobile app that the route has painted. */
export type RouteReadyAnnouncement = {
  isNeeded(pathname: string): boolean;
  post(): void;
};

type WebAppRouteKeyboardShortcutsLogicDeps = {
  routeReadyAnnouncement: RouteReadyAnnouncement;
  keyboardShortcuts: Pick<
    OptionsContextType["services"]["keyboardShortcuts"],
    "initialize"
  >;
  bgModules: Pick<OptionsContextType["bgModules"], "errorHandling">;
  events: OptionsContextType["events"];
};

/**
 * Starts the service of the whole app and reports a failure. The start
 * outlives the route, so it takes no signal.
 */
async function startKeyboardShortcuts({
  keyboardShortcuts,
  bgModules,
}: Pick<
  WebAppRouteKeyboardShortcutsLogicDeps,
  "keyboardShortcuts" | "bgModules"
>): Promise<boolean> {
  try {
    await keyboardShortcuts.initialize();
    return true;
  } catch (error) {
    bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context: "web-app:keyboard-shortcuts-initialize",
        errorClass: "yellow",
      },
    });
    return false;
  }
}

/**
 * Starts the keyboard shortcuts once the route's content has mounted, so they
 * never delay its first render. Bindings made before that wait in the service.
 */
export class WebAppRouteKeyboardShortcutsLogic extends Logic<
  WebAppRouteKeyboardShortcutsLogicDeps,
  Record<string, never>
> {
  constructor(deps: WebAppRouteKeyboardShortcutsLogicDeps) {
    super({ deps, initialState: {} });
  }

  protected async onInitialize(): Promise<void> {
    if (
      typeof window !== "undefined" &&
      typeof window.requestAnimationFrame === "function" &&
      this.deps.routeReadyAnnouncement.isNeeded(window.location.pathname)
    ) {
      let readyTimer: ReturnType<typeof setTimeout> | null = null;
      const frameId = window.requestAnimationFrame(() => {
        readyTimer = setTimeout(() => {
          readyTimer = null;
          this.deps.routeReadyAnnouncement.post();
        }, 0);
      });
      this.registerCleanup(() => {
        window.cancelAnimationFrame(frameId);
        if (readyTimer != null) {
          clearTimeout(readyTimer);
          readyTimer = null;
        }
      });
    }
    const signal = this.signal;
    const isStarted = await startKeyboardShortcuts(this.deps);
    if (isStarted || signal.aborted) {
      return;
    }
    this.deps.events.emitDetached({
      type: "showError",
      errorCategory: "yellow",
      message:
        "Keyboard shortcuts could not start. Reload the page to try again.",
    });
  }
}
