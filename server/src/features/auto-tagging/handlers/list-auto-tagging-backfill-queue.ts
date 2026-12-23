import type { FunctionHandlerOptions } from "../../core/handlers/types";
import { listAutoTaggingBackfillQueue } from "../utils/backfill";

export const listAutoTaggingBackfillQueueOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export { listAutoTaggingBackfillQueue };
