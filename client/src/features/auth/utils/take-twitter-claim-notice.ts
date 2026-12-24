import { Effect } from "effect";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import type { TwitterClaimDashboardNotice } from "../types";

/** The read deletes the stored notice, so it and its failure report also finish after the page closes. */
export function takeTwitterClaimNoticeEffect({
  auth,
  errorHandling,
  onNotice,
}: {
  auth: Pick<
    OptionsContextType["bgModules"]["auth"],
    "consumeTwitterClaimDashboardNotice"
  >;
  errorHandling: OptionsContextType["bgModules"]["errorHandling"];
  onNotice: (notice: TwitterClaimDashboardNotice | null) => void;
}): Effect.Effect<void, unknown> {
  return Effect.uninterruptible(
    Effect.tryPromise({
      try: () => auth.consumeTwitterClaimDashboardNotice(),
      catch: (error) => error,
    }).pipe(
      Effect.flatMap((notice) =>
        Effect.try({ try: () => onNotice(notice), catch: (error) => error }),
      ),
      Effect.tapError((error) =>
        Effect.sync(() =>
          errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: {
              context: "web-app:twitter-claim-dashboard-notice",
              errorClass: "yellow",
            },
          }),
        ),
      ),
    ),
  );
}
