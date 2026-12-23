import { expect, it, vi } from "vitest";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { SentryErrorReportService } from "./sentry-error-report-service";

it("sends only safe diagnostics after dispatch and records a failed delivery", async () => {
  const logger = new MemoryLoggerService();
  const sent: string[] = [];
  const delivery = Promise.withResolvers<Response>();
  const service = new SentryErrorReportService({
    dsn: "https://public@sentry.invalid/1",
    isProduction: true,
    logger,
    fetch: (_url, init) => {
      sent.push(String(init?.body));
      return delivery.promise;
    },
  });
  const error = new Error(import.meta.url);
  service.sendOperation(
    { type: "error", error, errorClass: "red", context: "save" },
    null,
  );
  delivery.reject(error);
  await vi.waitFor(() => expect(logger.entries).toHaveLength(1));
  expect(logger.entries[0]?.fields?.error).toBe(error);
  expect(sent).toHaveLength(1);
  expect(sent[0]).not.toContain(error.message);
  expect(JSON.parse(sent[0]!)).toMatchObject({
    tags: { context: "save", "error-class": "red" },
  });
});
