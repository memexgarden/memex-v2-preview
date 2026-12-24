import { Effect } from "effect";
import type {
  EnqueueAutoTaggingBackfillInput,
  GetAutoTaggingBackfillEstimateInput,
  ListAutoTaggingBackfillQueueInput,
} from "@app/common/features/auto-tagging/types";
import type { AutoTaggingRuleEntity } from "@app/common/features/page-interactions/types";
import { runRpcRead } from "@/features/core/utils/rpc/run-rpc-read";
import type { OperationContext } from "./operation-context";
import { requireCurrentUserId } from "./require-current-user-id";

function readAutoTaggingRules(ctx: OperationContext, signal: AbortSignal) {
  return Effect.gen(function* () {
    const userId = yield* Effect.tryPromise({
      try: () => requireCurrentUserId(ctx.deps),
      catch: (error) => error,
    });
    if (signal.aborted) return yield* Effect.interrupt;
    return yield* Effect.tryPromise({
      try: () =>
        ctx.deps.storage.pageInteractions.getAutoTaggingRules({
          user_id: userId,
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

export async function createAutoTaggingRule(
  ctx: OperationContext,
  params: {
    data: {
      tag_id?: string;
      add_tag_ids?: string[];
      enabled?: boolean;
      text_queries?: string[];
      ai_prompt?: string | null;
      content_types?: AutoTaggingRuleEntity["content_types"];
      condition_expression?: AutoTaggingRuleEntity["condition_expression"];
    };
  },
): Promise<{ ruleId: string }> {
  const userId = await requireCurrentUserId(ctx.deps);
  const result =
    await ctx.deps.storage.pageInteractions.createAutoTaggingRuleEntity(
      params.data,
      userId,
    );
  return { ruleId: result.id };
}

export async function updateAutoTaggingRule(
  ctx: OperationContext,
  params: {
    ruleId: string;
    data: Partial<
      Pick<
        AutoTaggingRuleEntity,
        | "tag_id"
        | "add_tag_ids"
        | "enabled"
        | "text_queries"
        | "ai_prompt"
        | "content_types"
        | "condition_expression"
      >
    >;
  },
): Promise<void> {
  const userId = await requireCurrentUserId(ctx.deps);
  await ctx.deps.storage.pageInteractions.updateAutoTaggingRuleEntity(
    params.ruleId,
    params.data,
    userId,
  );
}

export async function deleteAutoTaggingRule(
  ctx: OperationContext,
  params: { ruleId: string },
): Promise<void> {
  const userId = await requireCurrentUserId(ctx.deps);
  await ctx.deps.storage.pageInteractions.deleteAutoTaggingRuleEntity(
    params.ruleId,
    userId,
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

export async function enqueueAutoTaggingBackfill(
  ctx: OperationContext,
  params: EnqueueAutoTaggingBackfillInput,
) {
  return ctx.deps.services.cloudFunctions.callFunction(
    "enqueue-auto-tagging-backfill",
    params,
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
