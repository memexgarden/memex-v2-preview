import { Effect } from "effect";
import { Logic, type TaskState } from "@app/common/features/core/logic/logic";
import {
  readSharedInvite,
  type SharedInviteRouteDeps,
} from "./read-shared-invite";

export class SearchRouteLogic extends Logic<
  SharedInviteRouteDeps,
  {
    sharedResourceId: string | null;
    resolveState: TaskState;
    resolveError: string | null;
  }
> {
  constructor(deps: SharedInviteRouteDeps) {
    super({
      deps,
      initialState: {
        sharedResourceId: null,
        resolveState: deps.inviteToken ? "pristine" : "success",
        resolveError: null,
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    const inviteToken = this.deps.inviteToken;
    if (!inviteToken) {
      return;
    }
    await this.executeTask("resolve", () =>
      readSharedInvite({
        ...this.deps,
        inviteToken,
        context: "web-app:search-invite",
      }).pipe(
        Effect.map((resolved) =>
          this.setState({
            sharedResourceId:
              resolved.kind === "public_resource" &&
              resolved.resourceType === "search_scope"
                ? resolved.sharedResourceId
                : null,
          }),
        ),
      ),
    );
  }
}
