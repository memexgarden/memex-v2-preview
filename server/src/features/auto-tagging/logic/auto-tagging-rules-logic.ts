import { Logic } from "@app/common/features/core/logic/logic";
import type {
  CreateAutoTaggingRuleInput,
  CreateAutoTaggingRuleOutput,
  ListAutoTaggingRulesOutput,
} from "@app/common/features/auto-tagging/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";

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

  async list(userId: string): Promise<ListAutoTaggingRulesOutput> {
    const rules = await this.deps.storage.pageInteractions.getAutoTaggingRules({
      user_id: userId,
    });
    const managedRuleIds = this.deps.storage.views
      ? await this.deps.storage.views.listAiFilterRuleIds(userId)
      : new Set<string>();

    return { rules: rules.filter((rule) => !managedRuleIds.has(rule.id)) };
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
