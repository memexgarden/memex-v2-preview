import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { nextFrame } from "@/features/core/utils/next-frame";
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
 * Starts the service of the whole app and reports a failure. Returns whether
 * it started. The start outlives the route, so the route cannot interrupt it.
 */
function startKeyboardShortcuts({
  keyboardShortcuts,
  bgModules,
}: Pick<
  WebAppRouteKeyboardShortcutsLogicDeps,
  "keyboardShortcuts" | "bgModules"
>): Effect.Effect<boolean> {
  return Effect.tryPromise({
    try: () => keyboardShortcuts.initialize(),
    catch: (error) => error,
  }).pipe(
    Effect.as(true),
    Effect.catch((error) =>
      Effect.sync(() => {
        bgModules.errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: {
            context: "web-app:keyboard-shortcuts-initialize",
            errorClass: "yellow",
          },
        });
        return false;
      }),
    ),
    Effect.uninterruptible,
  );
}

/** Posts once the first frame has painted: the task after it runs then. */
function announceRouteReady(
  announcement: RouteReadyAnnouncement,
): Effect.Effect<void> {
  return nextFrame().pipe(
    Effect.andThen(Effect.yieldNow),
    Effect.andThen(Effect.sync(() => announcement.post())),
  );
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
    const { signal } = this;
    if (
      typeof window !== "undefined" &&
      typeof window.requestAnimationFrame === "function" &&
      this.deps.routeReadyAnnouncement.isNeeded(window.location.pathname)
    ) {
      void runBoundaryEffect(
        announceRouteReady(this.deps.routeReadyAnnouncement),
        { signal },
      ).catch((error) => {
        if (!signal.aborted) throw error;
      });
    }
    const isStarted = await runBoundaryEffect(
      startKeyboardShortcuts(this.deps),
    );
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
