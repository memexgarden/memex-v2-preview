import type {
  GetAutoTaggingBackfillEstimateInput,
  GetAutoTaggingBackfillEstimateOutput,
} from "@app/common/features/auto-tagging/types";
import { runHandlerEffect } from "../../core/handlers/handler-effect";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";
import * as backfill from "../utils/backfill";

export const getAutoTaggingBackfillEstimateOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export const getAutoTaggingBackfillEstimate = (
  input: GetAutoTaggingBackfillEstimateInput,
  deps: FunctionHandlerDeps,
): Promise<GetAutoTaggingBackfillEstimateOutput> =>
  runHandlerEffect(
    backfill.getAutoTaggingBackfillEstimate(input, deps),
    deps.request,
  );
