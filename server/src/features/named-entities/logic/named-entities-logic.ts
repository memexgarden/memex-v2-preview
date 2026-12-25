import type { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { BackendLogicProps } from "../../core/handlers/types";
import type {
  NamedEntityResolutionWorkflow,
  PersistNamedEntityResolutionParams,
  ResolvedMentionsResult,
  ResolveNamedEntityMentionsParams,
} from "../types";
import type { NamedEntityEvaluator } from "../utils/ambiguous-candidate-resolution";
import { resolveNamedEntityMentions } from "../utils/resolve-named-entity-mentions";
import { persistNamedEntityResolution } from "../utils/named-entities-persistence";

type NamedEntitiesLogicProps = Pick<
  BackendLogicProps<"namedEntities" | "namedEntitiesQdrant">,
  "storage"
> & {
  createEvaluator: (userId: string) => NamedEntityEvaluator;
};

export class NamedEntitiesLogic
  extends Logic<NamedEntitiesLogicProps, Record<string, never>>
  implements NamedEntityResolutionWorkflow
{
  constructor(deps: NamedEntitiesLogicProps) {
    super({ deps, initialState: {} });
  }

  resolveMentions(
    params: ResolveNamedEntityMentionsParams,
  ): Effect.Effect<ResolvedMentionsResult, unknown> {
    return resolveNamedEntityMentions({
      ...params,
      namedEntitiesStorage: this.deps.storage.namedEntities,
      aliases: this.deps.storage.namedEntitiesQdrant,
      typeSafe: this.deps.createEvaluator(params.userId),
    });
  }

  persistResolution(
    params: PersistNamedEntityResolutionParams,
  ): Effect.Effect<void, unknown> {
    return persistNamedEntityResolution({
      ...params,
      namedEntitiesStorage: this.deps.storage.namedEntities,
    });
  }
}
