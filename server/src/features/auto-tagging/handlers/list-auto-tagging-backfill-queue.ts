import type {
  ListAutoTaggingBackfillQueueInput,
  ListAutoTaggingBackfillQueueOutput,
} from "@app/common/features/auto-tagging/types";
import { runHandlerEffect } from "../../core/handlers/handler-effect";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";
import * as backfill from "../utils/backfill";

export const listAutoTaggingBackfillQueueOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export const listAutoTaggingBackfillQueue = (
  input: ListAutoTaggingBackfillQueueInput,
  deps: FunctionHandlerDeps,
): Promise<ListAutoTaggingBackfillQueueOutput> =>
  runHandlerEffect(
    backfill.listAutoTaggingBackfillQueue(input, deps),
    deps.request,
  );
