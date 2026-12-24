import type {
  ListAutoTaggingBackfillQueueInput,
  ListAutoTaggingBackfillQueueOutput,
} from "@app/common/features/auto-tagging/types";
import { runHandlerEffect } from "../../core/handlers/handler-effect";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";
import { readEffect } from "../../core/utils/read-effect";
import * as backfill from "../utils/backfill";

export const listAutoTaggingBackfillQueueOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export const listAutoTaggingBackfillQueue = (
  input: ListAutoTaggingBackfillQueueInput,
  deps: FunctionHandlerDeps,
): Promise<ListAutoTaggingBackfillQueueOutput> =>
  runHandlerEffect(
    readEffect((signal) =>
      backfill.listAutoTaggingBackfillQueue(input, deps, signal),
    ),
    deps.request,
  );
