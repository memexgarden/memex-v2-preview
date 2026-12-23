import {
  privateSentryEvent,
  sendDetachedReport,
} from "@app/common/features/error-handling/utils/failure-report";
import type { UserDoc } from "@app/common/features/users/types";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type {
  SentryErrorReportServiceInterface,
  SentryOperation,
} from "./types";

type ParsedSentryDsn = {
  storeUrl: string;
};

function createEventId(): string {
  const bytes = new Uint8Array(16);
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }

  return Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function parseSentryDsn(dsn: string | undefined): ParsedSentryDsn | null {
  if (!dsn) {
    return null;
  }

  try {
    const parsed = new URL(dsn);
    const publicKey = parsed.username;
    const projectId = parsed.pathname.split("/").filter(Boolean).at(-1);
    if (!publicKey || !projectId) {
      return null;
    }

    const basePath = parsed.pathname
      .split("/")
      .filter(Boolean)
      .slice(0, -1)
      .join("/");
    const pathPrefix = basePath ? `/${basePath}` : "";
    return {
      storeUrl: `${parsed.protocol}//${parsed.host}${pathPrefix}/api/${projectId}/store/?sentry_key=${encodeURIComponent(publicKey)}&sentry_version=7`,
    };
  } catch {
    return null;
  }
}

export class SentryErrorReportService implements SentryErrorReportServiceInterface {
  private readonly dsn: ParsedSentryDsn | null;

  constructor(
    private readonly deps: {
      dsn: string | undefined;
      isProduction: boolean;
      fetch: typeof fetch;
      logger: LoggerServiceInterface;
    },
  ) {
    this.dsn = deps.isProduction ? parseSentryDsn(deps.dsn) : null;
  }

  isEnabled(): boolean {
    return this.dsn != null;
  }

  sendOperation(operation: SentryOperation, _user: UserDoc | null): void {
    const dsn = this.dsn;
    if (!dsn) {
      return;
    }

    const event = privateSentryEvent(
      {
        event_id: createEventId(),
        timestamp: Date.now() / 1000,
        tags: {
          context: operation.context,
          "error-class":
            operation.type === "error" ? operation.errorClass : undefined,
        },
        message: operation.type === "message" ? operation.message : undefined,
      },
      {
        originalException:
          operation.type === "error" ? operation.error : undefined,
      },
    );
    if (!event) return;
    sendDetachedReport(
      () =>
        this.deps.fetch(dsn.storeUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(event),
        }),
      (error) =>
        this.deps.logger.warn("Failed to send a mobile Sentry event", {
          error,
        }),
    );
  }
}
