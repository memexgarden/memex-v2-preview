import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";
import { resumeInterruptedChatThreadIndexing } from "../../core/live/chat-thread-indexing";
import { runHandlerEffect } from "../../core/handlers/handler-effect";
import { backgroundWorkerServiceAuth } from "../../core/utils/background-worker-service-auth";

export const resumeContentProcessingOptions: FunctionHandlerOptions = {
  requiresAuth: false,
  serviceAuth: backgroundWorkerServiceAuth,
};

/**
 * Continues interrupted saves and chat indexing in the process that serves
 * both. The work outlives the reply. The process calls this after it started, and core
 * calls it when an admin queued chunks to embed.
 */
export async function resumeContentProcessing(
  _input: unknown,
  deps: FunctionHandlerDeps,
): Promise<{ started: true }> {
  const { backendSentry, edgeRuntime } = deps.services;
  const recovery =
    await deps.contentProcessingRecoveryWorkflow.createLogic(deps);
  const { signal } = deps.request;
  const track = (pass: Promise<unknown>, context: string) => {
    const reported = pass.catch((error: unknown) => {
      // The next start continues what a stopping process left.
      if (signal.aborted) return;
      backendSentry.captureException(error, { context });
    });
    edgeRuntime.getWaitUntil()?.(reported);
  };
  track(
    runHandlerEffect(recovery.recover(), deps.request),
    "content-processing-recovery",
  );
  track(
    resumeInterruptedChatThreadIndexing(deps),
    "chat-thread-indexing-recovery",
  );
  return { started: true };
}
