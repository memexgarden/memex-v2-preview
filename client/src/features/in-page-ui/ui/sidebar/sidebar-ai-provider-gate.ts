import { Effect } from "effect";
import type { SidebarLogicDependencies } from "./logic-state";

/**
 * Checks whether an AI provider is connected before opening Ask in the sidebar.
 * Waits for deferred provider-connection loading so Ask never opens the chat
 * sheet and then stacks the AI setup sheet on top of it.
 */
export const shouldBlockSidebarAgentChatEffect = (
  deps: Pick<
    SidebarLogicDependencies,
    "globalLogic" | "bgModules" | "events" | "uiCapabilities"
  >,
  signal: AbortSignal,
): Effect.Effect<boolean, unknown> =>
  Effect.gen(function* () {
    const result = yield* Effect.tryPromise({
      try: () =>
        deps.uiCapabilities.aiRuntime.checkAISubscriptionSetupIfMissing(
          deps.globalLogic,
          {
            signal,
            emitErrorToast: deps.events,
          },
        ),
      catch: (error) => error,
    });
    if (
      !signal.aborted &&
      result.status === "error" &&
      !result.alreadyCaptured
    ) {
      deps.bgModules.errorHandling.events.emitDetached({
        type: "captureError",
        error: result.error,
        options: {
          context: "sidebar-open-agent-chat-provider-check",
          errorClass: "red",
        },
      });
    }
    return result.status !== "connected";
  });
