import { getActionFailureMessage } from "@/features/web-extension-api/utils/invalidated-extension-message";
import type { YouTubeInjectionCore } from "./youtube-injection-types";

export function reportYoutubeError(
  ctx: Pick<YouTubeInjectionCore, "deps" | "getInputs">,
  {
    error,
    context,
    message,
    errorClass = "red",
  }: {
    error: unknown;
    context: string;
    message: string;
    errorClass?: "red" | "yellow";
  },
): void {
  ctx.deps.bgModules.errorHandling.events.emitDetached({
    type: "captureError",
    error,
    options: { context, errorClass },
  });
  ctx.getInputs().events.emitDetached({
    type: "showError",
    errorCategory: errorClass,
    message: getActionFailureMessage(ctx.deps.services.webExtension, message),
  });
}

/** For an action on a page without a video, such as a playlist link. */
export function showNoYoutubeVideo(
  ctx: Pick<YouTubeInjectionCore, "getInputs">,
): void {
  ctx.getInputs().events.emitDetached({
    type: "showError",
    errorCategory: "red",
    message:
      "Could not find a YouTube video on this page. Open a video and try again.",
  });
}
