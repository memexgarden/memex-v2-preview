import type {
  SweepAutoTaggingBackfillInput,
  SweepAutoTaggingBackfillOutput,
} from "@app/common/features/auto-tagging/types";
import type { FunctionHandlerOptions } from "../../core/handlers/types";
import { backgroundWorkerServiceAuth } from "../../core/handlers/background-worker-service-auth";
import { sweepAutoTaggingBackfill } from "../utils/backfill";

export const sweepAutoTaggingBackfillOptions: FunctionHandlerOptions = {
  requiresAuth: false,
  serviceAuth: backgroundWorkerServiceAuth,
};

export { sweepAutoTaggingBackfill };

export type { SweepAutoTaggingBackfillInput, SweepAutoTaggingBackfillOutput };
