import type { ErrorHandlingBackgroundEvent } from "@/features/error-handling/logic/types";
import type { AIChatDependencies } from "./ai-chat-logic-types";

type CaptureErrorOptions = Extract<
  ErrorHandlingBackgroundEvent,
  { type: "captureError" }
>["options"];

/** For work that finishes after the chat closes: the report needs no open page. */
export function reportChatError(
  { deps }: { deps: Pick<AIChatDependencies, "bgModules"> },
  error: unknown,
  options: CaptureErrorOptions,
): void {
  deps.bgModules.errorHandling.events.emitDetached({
    type: "captureError",
    error,
    options,
  });
}
