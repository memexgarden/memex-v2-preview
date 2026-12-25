import { Effect } from "effect";
import {
  attempt,
  attemptWrite,
  DATABASE_RETRY,
} from "../../core/utils/attempt";
import { getContentProcessingOwnershipKey } from "../../core/utils/content-processing-ownership";
import { endOldItems } from "../../core/utils/end-old-items";
import type {
  ContentProcessingOperations,
  ContentProcessingStage,
} from "../types";
import { createStageFailurePatch } from "./processing-requests";

const STAGES: ContentProcessingStage[] = [
  "fetch",
  "enrichment",
  "indexing",
  "auto_tagging",
];

/** Ends requests, unless a process works on them or they changed. */
export const endOldContentProcessingRequests: ContentProcessingOperations["endOldContentProcessingRequests"] =
  ({
    deps,
    kind,
    requestIds,
    updatedBefore,
    error,
    isOwnedElsewhere,
    isSavedWithoutTags,
    isReplaced,
    onEnded,
  }) => {
    const { contentProcessing } = deps.storage;
    const end = (requestId: string) =>
      Effect.gen(function* () {
        const request = yield* attempt(() =>
          contentProcessing.loadRequest(requestId),
        ).pipe(Effect.retry(DATABASE_RETRY));
        if (
          !request ||
          !["queued", "running"].includes(request.overall_status) ||
          (updatedBefore &&
            Date.parse(request.updated_at) >= Date.parse(updatedBefore)) ||
          (isOwnedElsewhere && (yield* isOwnedElsewhere(request)))
        ) {
          return false;
        }
        const stage = STAGES.find((name) =>
          ["pending", "running"].includes(request[`${name}_status`]),
        );
        if (!stage) {
          // Every stage ended, and only the result of the request is missing.
          yield* attemptWrite(() =>
            contentProcessing.updateLockedRequest({
              requestId,
              reconcile: true,
            }),
          );
          return false;
        }
        if (isSavedWithoutTags && (yield* isSavedWithoutTags(request))) {
          return yield* attemptWrite(() =>
            contentProcessing.updateRequestIfUnchanged({
              requestId,
              updatedAt: request.updated_at,
              patch: {
                auto_tagging_status: "skipped",
                auto_tagging_error: null,
                auto_tagging_finished_at: new Date().toISOString(),
                current_stage: "completed",
                overall_status: "completed",
                last_error_stage: null,
                last_error_message: null,
              },
            }),
          );
        }
        const replaced = isReplaced ? yield* isReplaced(request) : false;
        const isEnded = yield* attemptWrite(() =>
          contentProcessing.updateRequestIfUnchanged({
            requestId,
            updatedAt: request.updated_at,
            patch: {
              // The lists of failed saves and failed tags read the stage.
              ...(replaced
                ? {
                    [`${stage}_status`]: "skipped",
                    last_error_message: "A newer save replaced this one.",
                  }
                : createStageFailurePatch(stage, error.message)),
              current_stage: stage,
              overall_status: "failed",
            },
          }),
        );
        if (isEnded && !replaced && onEnded) yield* onEnded(request);
        return isEnded;
      });
    return endOldItems({
      kind,
      ids: requestIds,
      services: deps.services,
      end: (requestId) =>
        deps.services.workOwnership
          .runIfFree(
            getContentProcessingOwnershipKey(requestId),
            end(requestId),
          )
          .pipe(Effect.map((owned) => owned.acquired && owned.result)),
    });
  };
