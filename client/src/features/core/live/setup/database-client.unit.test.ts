// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { InMemoryErrorHandlingService } from "@/features/error-handling/services/in-memory-error-handling-service";
import { createPreviewDatabaseClient } from "./database-client";

const reports = vi.hoisted(() => [] as unknown[]);
vi.mock(
  "@/features/error-handling/services/background-sentry-error-handling-service",
  () => ({
    BackgroundSentryErrorHandlingService: class extends InMemoryErrorHandlingService {
      override errors = reports;
    },
  }),
);

afterEach(() => {
  reports.length = 0;
  vi.unstubAllGlobals();
});

beforeEach(() => vi.stubGlobal("MEMEX_PUBLISHABLE_KEY", "test-key"));

/** The server refuses the request, and its answer breaks off when `fail` runs. */
function refuseRequest() {
  const started = Promise.withResolvers<(error: Error) => void>();
  vi.stubGlobal(
    "fetch",
    async () =>
      new Response(
        new ReadableStream({
          start: (body) => started.resolve((error) => body.error(error)),
        }),
        { status: 401 },
      ),
  );
  return started.promise;
}

it("reports nothing when a stopped request ends the answer", async () => {
  const answer = refuseRequest();
  const stop = new AbortController();
  const read = createPreviewDatabaseClient()
    .from("content_entities")
    .select("id")
    .abortSignal(stop.signal);
  const done = Promise.resolve(read);
  const breakOff = await answer;
  await new Promise((resolve) => setTimeout(resolve));
  stop.abort();
  breakOff(new DOMException("Stopped", "AbortError"));
  await done.catch(() => undefined);

  expect(reports).toEqual([]);
});

it("reports an answer that breaks off by itself", async () => {
  const answer = refuseRequest();
  const done = Promise.resolve(
    createPreviewDatabaseClient().from("content_entities").select("id"),
  );
  (await answer)(new Error("Connection lost"));
  await done.catch(() => undefined);

  expect(reports).toHaveLength(1);
  expect(String(reports[0])).toContain("Connection lost");
});
