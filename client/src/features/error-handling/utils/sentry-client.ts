import { privateSentryEvent } from "@app/common/features/error-handling/utils/failure-report";
// Static named imports, so the bundler can drop the rest of `@sentry/browser`
// (Replay, Feedback) even when `background-sentry-error-handling-service.ts`
// inlines its dynamic import of this module into a single-chunk build.
import {
  BrowserClient,
  defaultStackParser,
  getDefaultIntegrations,
  makeFetchTransport,
} from "@sentry/browser";

export function createBackgroundSentryClient(): BrowserClient {
  return new BrowserClient({
    dsn: import.meta.env.VITE_SENTRY_DSN,
    sendDefaultPii: false,
    beforeSend: privateSentryEvent,
    environment: import.meta.env.MODE,
    initialScope: { tags: { context: "background" } },
    enabled: true,
    transport: makeFetchTransport,
    stackParser: defaultStackParser,
    integrations: getDefaultIntegrations({}).filter(
      ({ name }) =>
        !["BrowserApiErrors", "Breadcrumbs", "GlobalHandlers"].includes(name),
    ),
  });
}
