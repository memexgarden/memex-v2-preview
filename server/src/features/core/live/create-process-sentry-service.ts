import { BackendSentryService } from "../../error-handling/services/backend-sentry-service";
import type { BackendSentryServiceInterface } from "../../error-handling/types";
import { getEnv } from "../utils/env";

/** The Sentry client for errors that no request handler catches. */
export function createProcessSentryService(): BackendSentryServiceInterface {
  return new BackendSentryService({
    dsn: getEnv("SENTRY_DSN"),
    isEnabled: () =>
      Boolean(getEnv("SENTRY_DSN")) && process.env.NODE_ENV !== "test",
    getEnvironment: () => process.env.NODE_ENV || "production",
  });
}
