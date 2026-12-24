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
    message,
  });
}
