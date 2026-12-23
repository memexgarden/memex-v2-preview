import { Effect } from "effect";
import { cacheRead } from "@/features/core/utils/cache-read";
import { Logic, type TaskState } from "@app/common/features/core/logic/logic";
import { classifySharedInviteError } from "@/features/sharing/utils/shared-invite-error";
import type { OptionsContextType } from "@/features/core/live/options-script/types";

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

export class ViewRouteLogic extends Logic<
  SharedInviteRouteDeps,
  { resolveInviteState: TaskState; resolveInviteError: string | null }
> {
  constructor(deps: SharedInviteRouteDeps) {
    super({
      deps,
      initialState: {
        resolveInviteState: deps.inviteToken ? "pristine" : "success",
        resolveInviteError: null,
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    const inviteToken = this.deps.inviteToken;
    if (!inviteToken) {
      return;
    }
    await this.executeTask("resolveInvite", () =>
      readSharedInvite({
        ...this.deps,
        inviteToken,
        context: "web-app:view-invite",
      }).pipe(Effect.asVoid),
    );
  }
}
