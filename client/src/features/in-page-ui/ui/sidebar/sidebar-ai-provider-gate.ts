import { Effect } from "effect";
import { checkAISubscriptionSetupIfMissing } from "@/features/ai-runtime/ui/provider-connection-required";
import type { SidebarLogicDependencies } from "./logic-state";

/**
 * Checks whether an AI provider is connected before opening Ask in the sidebar.
 * Waits for deferred provider-connection loading so Ask never opens the chat
 * sheet and then stacks the AI setup sheet on top of it.
 */
export const shouldBlockSidebarAgentChatEffect = (
  deps: Pick<SidebarLogicDependencies, "globalLogic" | "bgModules" | "events">,
  signal: AbortSignal,
): Effect.Effect<boolean, unknown> =>
  Effect.tryPromise({
    try: () =>
      checkAISubscriptionSetupIfMissing(deps.globalLogic, {
        signal,
        emitErrorToast: deps.events,
      }),
    catch: (error) => error,
  }).pipe(
    Effect.tap((result) =>
      result.status === "error" && !result.alreadyCaptured
        ? Effect.sync(() => {
            deps.bgModules.errorHandling.events.emitDetached({
              type: "captureError",
              error: result.error,
              options: {
                context: "sidebar-open-agent-chat-provider-check",
                errorClass: "red",
              },
            });
          })
        : Effect.void,
    ),
    Effect.map((result) => result.status !== "connected"),
  );
