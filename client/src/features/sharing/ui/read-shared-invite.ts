import { Effect } from "effect";
import { cacheRead } from "@/features/core/utils/cache-read";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import { classifySharedInviteError } from "../utils/shared-invite-error";

export type SharedInviteRouteDeps = {
  inviteToken?: string;
  search: OptionsContextType["bgModules"]["search"];
  errorHandling: OptionsContextType["bgModules"]["errorHandling"];
};

/** Reads the invite of a shared link and reports a failure that is not the fault of the link. */
export function readSharedInvite({
  inviteToken,
  search,
  errorHandling,
  context,
}: SharedInviteRouteDeps & { inviteToken: string; context: string }) {
  return cacheRead(() => search.resolveSharedInvite({ key: inviteToken })).pipe(
    Effect.mapError((error) => {
      const classified = classifySharedInviteError(error);
      if (!classified.isExpectedClientError) {
        errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: { context, errorClass: "yellow" },
        });
      }
      return new Error(classified.message);
    }),
  );
}
