import { Effect } from "effect";
import type { OptionsContextType } from "@/features/core/live/options-script/types";

export function resolveTwitterBotDashboardViewerEffect({
  auth,
  globalLogic,
  tid,
  onSettled,
}: {
  auth: Pick<
    OptionsContextType["bgModules"]["auth"],
    "resolveTwitterBotDashboardViewer"
  >;
  globalLogic: Pick<
    OptionsContextType["globalLogic"],
    "setTwitterBotDashboardViewer"
  >;
  tid: string;
  onSettled: () => void;
}): Effect.Effect<void> {
  return Effect.tryPromise({
    try: () => auth.resolveTwitterBotDashboardViewer({ tid }),
    catch: (error) => error,
  }).pipe(
    Effect.match({
      onSuccess: (viewerState) => {
        onSettled();
        globalLogic.setTwitterBotDashboardViewer({
          ...viewerState,
          requestedTid: tid,
        });
      },
      onFailure: (error) => {
        onSettled();
        console.error("Failed to resolve twitter bot dashboard viewer", error);
        globalLogic.setTwitterBotDashboardViewer({
          status: "error",
          requestedTid: tid,
          twitterHandle: tid,
          isReadOnly: true,
          message:
            error instanceof Error
              ? error.message
              : "Unknown twitter bot dashboard viewer error",
        });
      },
    }),
  );
}
