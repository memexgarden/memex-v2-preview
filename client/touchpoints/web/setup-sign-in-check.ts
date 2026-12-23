import { ConsoleLoggerService } from "@app/common/features/core/services/console-logger-service";
import { BackgroundSentryErrorHandlingService } from "@/features/error-handling/services/background-sentry-error-handling-service";
import type { SignUpProvider } from "@/features/self-hosting/ui/sign-up-providers";
import { renderVerifySignIn as renderVerifySignInPage } from "@/features/self-hosting/ui/self-hosted-setup/verify-sign-in";
import { getPublicWebApp } from "./public-frontend-app";

const errorHandling = new BackgroundSentryErrorHandlingService({
  logger: new ConsoleLoggerService({ minLevel: "debug" }),
});

/** The page that a sign-up provider returns to when an admin checks its credentials. */
export function renderVerifySignIn(provider: SignUpProvider): void {
  renderVerifySignInPage({ provider, app: getPublicWebApp(), errorHandling });
}
