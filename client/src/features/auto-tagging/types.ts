import type { TaskState } from "@app/common/features/core/logic/logic";
import type { AutoTaggingRuleEntity } from "@app/common/features/page-interactions/types";

export interface AutoTaggingGlobalLogicPluginState {
  loadState: TaskState;
  loadError: string | null;
  rulesById: Record<string, AutoTaggingRuleEntity>;
}
