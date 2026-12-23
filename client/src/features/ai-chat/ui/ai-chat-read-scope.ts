import type { AIChatOperationContext } from "./ai-chat-operation-context";
import { releaseSharedThreadLinks } from "./ai-chat-share-link";
import { getLiveGlobalState } from "./ai-chat-view-source";

/**
 * Stops the thread, model and link reads of the thread that was open, and
 * gives the signal for the reads of the next one.
 */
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
 * them for the account that signs in. So only a known account can change.
 */
export function trackAccount(
  ctx: Pick<AIChatOperationContext, "deps">,
): () => boolean {
  const userId = getLiveGlobalState(ctx).user?.id;
  return () => userId != null && getLiveGlobalState(ctx).user?.id !== userId;
}
