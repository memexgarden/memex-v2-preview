import type {
  EnqueueAutoTaggingBackfillInput,
  EnqueueAutoTaggingBackfillOutput,
} from "@app/common/features/auto-tagging/types";
import type { FunctionHandlerOptions } from "../../core/handlers/types";
import { enqueueAutoTaggingBackfill } from "../utils/backfill";

export const enqueueAutoTaggingBackfillOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export { enqueueAutoTaggingBackfill };

export type {
  EnqueueAutoTaggingBackfillInput,
  EnqueueAutoTaggingBackfillOutput,
};
