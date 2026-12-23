import { Effect } from "effect";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import type { AutoTaggingManagerDependencies } from "./auto-tagging-manager-state";

type BgModules = ExtUIContextType["bgModules"];

/**
 * Opens the support chat for the user's click. A failure is an answer to that
 * click, so it is reported also when the manager closed in the meantime.
 */
export function openAutoTaggingSupportChat(
  deps: {
    bgModules: Pick<BgModules, "errorHandling"> & {
      auth: Pick<BgModules["auth"], "getCurrentUser">;
    };
  },
  params: {
    anchor: Element;
    supportChat: AutoTaggingManagerDependencies["uiCapabilities"]["supportChat"];
  },
): Effect.Effect<void, unknown> {
  return Effect.uninterruptible(
    Effect.tryPromise({
      try: () =>
        params.supportChat.openSupportChat({
          getCurrentUser: () => deps.bgModules.auth.getCurrentUser(),
          anchor: params.anchor,
        }),
      catch: (error) => error,
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          deps.bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: {
              context: "Failed to open auto-tagging support chat",
              errorClass: "yellow",
            },
          });
        }),
      ),
    ),
  );
}
