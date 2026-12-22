import type { FunctionHandlerOptions } from "../../core/handlers/types";
import { enqueueAutoTaggingBackfill } from "../utils/backfill";

export const enqueueAutoTaggingBackfillOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export { enqueueAutoTaggingBackfill };
