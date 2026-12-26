import type {
  EnqueueAutoTaggingBackfillInput,
  EnqueueAutoTaggingBackfillOutput,
} from "@app/common/features/auto-tagging/types";
import { runHandlerEffect } from "../../core/handlers/handler-effect";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";
import * as backfill from "../utils/backfill";

export const enqueueAutoTaggingBackfillOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

/** Runs without the signal of the caller, so that a submit always finishes. */
export const enqueueAutoTaggingBackfill = (
  input: EnqueueAutoTaggingBackfillInput,
  deps: FunctionHandlerDeps,
): Promise<EnqueueAutoTaggingBackfillOutput> =>
  runHandlerEffect(backfill.enqueueAutoTaggingBackfill(input, deps));
