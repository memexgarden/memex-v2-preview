import { Effect } from "effect";
import type {
  EnqueueAutoTaggingBackfillOutput,
  GetAutoTaggingBackfillEstimateInput,
  ListAutoTaggingBackfillQueueInput,
} from "@app/common/features/auto-tagging/types";
import type { AutoTaggingRuleEntity } from "@app/common/features/page-interactions/types";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { readAccountAccessToken } from "@/features/core/utils/require-current-account";
import { runRpcRead } from "@/features/core/utils/rpc/run-rpc-read";
import type { PageInteractionsBackgroundRemoteInterface } from "../logic/types";
import type { OperationContext } from "./operation-context";
import { requireCurrentUserId } from "./require-current-user-id";

type WriteParams<
  Name extends
    | "createAutoTaggingRule"
    | "updateAutoTaggingRule"
    | "deleteAutoTaggingRule"
    | "enqueueAutoTaggingBackfill",
> = Parameters<PageInteractionsBackgroundRemoteInterface[Name]>[0];

function readAutoTaggingRules(ctx: OperationContext, signal: AbortSignal) {
  return Effect.gen(function* () {
    const userId = yield* Effect.tryPromise({
      try: () => requireCurrentUserId(ctx.deps),
      catch: (error) => error,
    });
    if (signal.aborted) return yield* Effect.interrupt;
    return yield* Effect.tryPromise({
      try: (readSignal) =>
        ctx.deps.storage.pageInteractions.getAutoTaggingRules({
          user_id: userId,
          signal: readSignal,
        }),
      catch: (error) => error,
    });
  });
}

export async function getAutoTaggingRules(
  ctx: OperationContext,
): Promise<AutoTaggingRuleEntity[]> {
  return ctx.withRpcReadSignal((signal) =>
    runRpcRead(readAutoTaggingRules(ctx, signal), signal),
  );
}

export async function getAutoTaggingRulesForTagIds(
  ctx: OperationContext,
  params: {
    tagIds: string[];
  },
): Promise<AutoTaggingRuleEntity[]> {
  const userId = await requireCurrentUserId(ctx.deps);
  return ctx.deps.storage.pageInteractions.getAutoTaggingRulesForTagIds(
    params.tagIds,
    { user_id: userId },
  );
}

/** Writes a rule for the account that asked for it. */
function writeRule<A>(
  ctx: OperationContext,
  expectedUserId: string | undefined,
  write: (
    storage: OperationContext["deps"]["storage"]["pageInteractions"],
    userId: string,
  ) => Promise<A>,
): Promise<A> {
  return runBoundaryEffect(
    Effect.gen(function* () {
      const userId = yield* Effect.tryPromise({
        try: () => requireCurrentUserId(ctx.deps, expectedUserId),
        catch: (error) => error,
      });
      return yield* Effect.tryPromise({
        try: () => write(ctx.deps.storage.pageInteractions, userId),
        catch: (error) => error,
      });
    }),
  );
}

export function createAutoTaggingRule(
  ctx: OperationContext,
  { data, expectedUserId }: WriteParams<"createAutoTaggingRule">,
): Promise<{ ruleId: string }> {
  return writeRule(ctx, expectedUserId, (storage, userId) =>
    storage
      .createAutoTaggingRuleEntity(data, userId)
      .then(({ id }) => ({ ruleId: id })),
  );
}

export function updateAutoTaggingRule(
  ctx: OperationContext,
  { ruleId, data, expectedUserId }: WriteParams<"updateAutoTaggingRule">,
): Promise<void> {
  return writeRule(ctx, expectedUserId, (storage, userId) =>
    storage.updateAutoTaggingRuleEntity(ruleId, data, userId),
  );
}

export function deleteAutoTaggingRule(
  ctx: OperationContext,
  { ruleId, expectedUserId }: WriteParams<"deleteAutoTaggingRule">,
): Promise<void> {
  return writeRule(ctx, expectedUserId, (storage, userId) =>
    storage.deleteAutoTaggingRuleEntity(ruleId, userId),
  );
}

export async function getAutoTaggingBackfillEstimate(
  ctx: OperationContext,
  params: GetAutoTaggingBackfillEstimateInput,
) {
  return ctx.withRpcReadSignal((signal) =>
    runRpcRead(
      Effect.tryPromise({
        try: (readSignal) =>
          ctx.deps.services.cloudFunctions.callFunction(
            "get-auto-tagging-backfill-estimate",
            params,
            { signal: readSignal },
          ),
        catch: (error) => error,
      }),
      signal,
    ),
  );
}

export function enqueueAutoTaggingBackfill(
  ctx: OperationContext,
  { expectedUserId, ...input }: WriteParams<"enqueueAutoTaggingBackfill">,
): Promise<EnqueueAutoTaggingBackfillOutput> {
  const { auth, cloudFunctions } = ctx.deps.services;
  return runBoundaryEffect(
    Effect.gen(function* () {
      const userId = yield* Effect.tryPromise({
        try: () => requireCurrentUserId(ctx.deps, expectedUserId),
        catch: (error) => error,
      });
      const accessToken = yield* readAccountAccessToken(auth, userId);
      return yield* Effect.tryPromise({
        try: () =>
          cloudFunctions.callFunction("enqueue-auto-tagging-backfill", input, {
            accessToken,
          }),
        catch: (error) => error,
      });
    }),
  );
}

export async function listAutoTaggingBackfillQueue(
  ctx: OperationContext,
  params: ListAutoTaggingBackfillQueueInput = {},
) {
  return ctx.withRpcReadSignal((signal) =>
    runRpcRead(
      Effect.tryPromise({
        try: (readSignal) =>
          ctx.deps.services.cloudFunctions.callFunction(
            "list-auto-tagging-backfill-queue",
            params,
            { signal: readSignal },
          ),
        catch: (error) => error,
      }),
      signal,
    ),
  );
}
