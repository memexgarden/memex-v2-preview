import { Effect } from "effect";
import { Logic, type TaskState } from "@app/common/features/core/logic/logic";
import {
  readSharedInvite,
  type SharedInviteRouteDeps,
} from "./read-shared-invite";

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
