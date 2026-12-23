import { Logic } from "@app/common/features/core/logic/logic";
import { discoverMemexActions } from "@app/common/features/core/utils/agent-actions/agent-action-discovery";
import { type DiscoverMemexActionsInput } from "@app/common/features/agent-actions/types";

export class AgentActionDiscoveryLogic extends Logic<
  Record<string, never>,
  Record<string, never>
> {
  constructor(deps: Record<string, never>) {
    super({ deps, initialState: {} });
  }

  discover(input: Pick<DiscoverMemexActionsInput, "request" | "maxActions">) {
    return discoverMemexActions({ surface: "api", ...input });
  }
}
