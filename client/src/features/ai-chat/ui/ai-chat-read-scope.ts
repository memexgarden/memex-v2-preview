import { Effect } from "effect";
import { waitForAbort } from "@/features/core/utils/cache-read";
import type { AIChatOperationContext } from "./ai-chat-operation-context";
import { releaseSharedThreadLinks } from "./ai-chat-share-link";
import { getLiveGlobalState } from "./ai-chat-view-source";

export function startThreadReads(
  ctx: Pick<AIChatOperationContext, "fields" | "getState" | "setState">,
): AbortSignal {
  const signal = ctx.fields.threadRequest.start();
  ctx.fields.threadReads = signal;
  releaseSharedThreadLinks(ctx);
  const { providerRuntimeModels, providerRuntimeModelsLoadState } =
    ctx.getState();
  if (providerRuntimeModelsLoadState === "running") {
    ctx.setState({
      providerRuntimeModelsLoadState: providerRuntimeModels.length
        ? "success"
        : "pristine",
    });
  }
  return signal;
}

/**
 * Reads that start before the sign-in stay valid, because the server answers
 * them for the account that signs in. So the first account that signs in is
 * not a change, and the next one is.
 */
export function trackAccount(
  ctx: Pick<AIChatOperationContext, "deps">,
): () => boolean {
  let userId = getLiveGlobalState(ctx).user?.id;
  return () => {
    const currentUserId = getLiveGlobalState(ctx).user?.id;
    userId ??= currentUserId;
    return currentUserId !== userId;
  };
}

/**
 * A page can show the chat while its first load still runs. That load brings
 * the settings, which have the chosen model and the AI provider connections.
 */
export function waitForPageLoad(
  { deps: { globalLogic } }: Pick<AIChatOperationContext, "deps">,
  signal: AbortSignal,
): Effect.Effect<void> {
  const pageLoaded = Effect.callback<void>((resume) => {
    const check = () => {
      if (globalLogic.state.loadState === "running") return;
      unsubscribe();
      resume(Effect.void);
    };
    const unsubscribe = globalLogic.subscribe(check);
    check();
    return Effect.sync(unsubscribe);
  });
  return Effect.raceFirst(waitForAbort(signal), pageLoaded);
}
