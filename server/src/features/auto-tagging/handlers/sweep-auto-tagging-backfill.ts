import type { FunctionHandlerOptions } from "../../core/handlers/types";
import { backgroundWorkerServiceAuth } from "../../core/utils/background-worker-service-auth";
import { sweepAutoTaggingBackfill } from "../utils/backfill";

export const sweepAutoTaggingBackfillOptions: FunctionHandlerOptions = {
  requiresAuth: false,
  serviceAuth: backgroundWorkerServiceAuth,
};

export { sweepAutoTaggingBackfill };
