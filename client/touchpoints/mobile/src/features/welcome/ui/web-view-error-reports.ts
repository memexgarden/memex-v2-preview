import { type MobileContentScriptErrorReportMessage } from "@app/common/features/mobile-browser/mobile-browser-bridge";
import { CHILD_ERROR_REPORTS_PER_MINUTE } from "./welcome-screen-helpers";
import type { WelcomeScreenContext } from "./welcome-screen-sessions";

/** At most `CHILD_ERROR_REPORTS_PER_MINUTE` website view reports per minute. */
export function allowChildErrorReport(
  deps: Pick<WelcomeScreenContext, "child">,
): boolean {
  const now = Date.now();
  deps.child.childErrorReportTimes = deps.child.childErrorReportTimes.filter(
    (time) => now - time < 60_000,
  );
  if (
    deps.child.childErrorReportTimes.length >= CHILD_ERROR_REPORTS_PER_MINUTE
  ) {
    return false;
  }
  deps.child.childErrorReportTimes.push(now);
  return true;
}
export function reportWebViewRuntimeError(
  deps: Pick<WelcomeScreenContext, "services">,
  message: MobileContentScriptErrorReportMessage,
  surface: "child" | "sidebar",
): void {
  const context = `${surface === "child" ? "child-webview" : "sidebar-view"}:sidebar-runtime${message.context ? `:${message.context}` : ""}`;
  if (message.kind === "message") {
    deps.services.errorHandling.captureMessage(message.message, {
      context,
    });
    return;
  }
  const error = new Error(message.message);
  if (message.name) {
    error.name = message.name;
  }
  if (message.stack) {
    error.stack = message.stack;
  }
  // Any website writes the website view's reports: never a red alert.
  const errorClass =
    surface === "child" && message.errorClass === "red"
      ? "yellow"
      : (message.errorClass ?? "yellow");
  deps.services.errorHandling.captureError(error, {
    context,
    errorClass,
  });
}
export const captureMobileWebViewError = (
  deps: Pick<WelcomeScreenContext, "services">,
  context: string,
  error: unknown,
) => {
  deps.services.errorHandling.captureError(error, {
    context,
    errorClass: "yellow",
  });
};
