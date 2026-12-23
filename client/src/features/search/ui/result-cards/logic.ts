import type { ResultCardActions } from "./logic-state";

export type { ResultCardActions, ResultCardViewMode } from "./logic-state";
export {
  getEntityShareTitle,
  resolveEntityFromCache,
} from "@/features/core/utils/content-entity";

export type ResultCardLogic = ResultCardActions;
