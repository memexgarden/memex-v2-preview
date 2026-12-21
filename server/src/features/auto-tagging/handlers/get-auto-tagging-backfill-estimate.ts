import type {
  GetAutoTaggingBackfillEstimateInput,
  GetAutoTaggingBackfillEstimateOutput,
} from "@app/common/features/auto-tagging/types";
import type { FunctionHandlerOptions } from "../../core/handlers/types";
import { getAutoTaggingBackfillEstimate } from "../utils/backfill";

export const getAutoTaggingBackfillEstimateOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export { getAutoTaggingBackfillEstimate };

export type {
  GetAutoTaggingBackfillEstimateInput,
  GetAutoTaggingBackfillEstimateOutput,
};
