import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type {
  CreateAutoTaggingRuleInput,
  CreateAutoTaggingRuleOutput,
  ListAutoTaggingRulesOutput,
} from "@app/common/features/auto-tagging/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { readEffect } from "../../core/utils/read-effect";

type AutoTaggingRulesLogicDeps = Pick<
  FunctionHandlerDeps,
  "storage" | "getServerTimestamp"
>;

export class AutoTaggingRulesLogic extends Logic<
  AutoTaggingRulesLogicDeps,
  Record<string, never>
> {
  constructor(deps: AutoTaggingRulesLogicDeps) {
    super({ deps, initialState: {} });
  }

  list(userId: string): Effect.Effect<ListAutoTaggingRulesOutput, unknown> {
    const { pageInteractions, views } = this.deps.storage;
    return Effect.gen(function* () {
      const rules = yield* readEffect(() =>
        pageInteractions.getAutoTaggingRules({ user_id: userId }),
      );
      const managedRuleIds = views
        ? yield* readEffect(() => views.listAiFilterRuleIds(userId))
        : new Set<string>();
      return { rules: rules.filter((rule) => !managedRuleIds.has(rule.id)) };
    });
  }

  async create(
    input: CreateAutoTaggingRuleInput,
    userId: string,
  ): Promise<CreateAutoTaggingRuleOutput> {
    if (!input.data || typeof input.data !== "object") {
      throw new Error("data is required");
    }
    const { id } =
      await this.deps.storage.pageInteractions.createAutoTaggingRuleEntity(
        input.data,
        userId,
        this.deps.getServerTimestamp(),
      );
    return { ruleId: id };
  }
}
