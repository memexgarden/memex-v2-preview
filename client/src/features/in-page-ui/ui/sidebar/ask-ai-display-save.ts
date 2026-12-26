import { Effect, Exit } from "effect";
import type {
  SidebarLogicDependencies,
  SidebarLogicState,
} from "./logic-state";
import { reportSidebarWriteFailure } from "./sidebar-write-report";

export type AskAiDisplaySaves = { running: number; savedFloating: boolean };

/**
 * Shows the display at once and saves it on this device. The settings save one
 * pick after the other, and when the last one fails, the sidebar goes back to
 * the display that was saved last.
 */
export function saveAskAiDisplayEffect(
  deps: Pick<SidebarLogicDependencies, "globalLogic" | "bgModules"> & {
    saves: AskAiDisplaySaves;
    signal: AbortSignal;
    getState(): Pick<SidebarLogicState, "isFloating">;
    setState(patch: Pick<SidebarLogicState, "isFloating">): void;
  },
  display: "floating" | "sidebar",
): Effect.Effect<void, unknown> {
  const { saves, signal } = deps;
  const isFloating = display === "floating";
  return Effect.suspend(() => {
    if (saves.running === 0) saves.savedFloating = deps.getState().isFloating;
    saves.running += 1;
    deps.setState({ isFloating });
    return reportSidebarWriteFailure(
      deps,
      Effect.tryPromise({
        try: () =>
          deps.globalLogic.plugins.settings.updateSidebarModeLocalConfig({
            askAiDisplay: display,
          }),
        catch: (error) => error,
      }).pipe(
        Effect.onExit((exit) =>
          Effect.sync(() => {
            saves.running -= 1;
            if (Exit.isSuccess(exit)) saves.savedFloating = isFloating;
            else if (saves.running === 0 && !signal.aborted)
              deps.setState({ isFloating: saves.savedFloating });
          }),
        ),
      ),
      {
        context: "sidebar-set-ask-ai-display",
        message: "Could not save where Ask AI opens.",
      },
    );
  });
}
