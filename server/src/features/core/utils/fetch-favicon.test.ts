import { Effect } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";
import type { FaviconDiscoveryServiceInterface } from "@app/common/features/favicons/services/types";
import { fetchFaviconExhaustive } from "./fetch-favicon";

const PNG = btoa("\x89PNG\r\n\x1a\n");

/** A site that has only the answers of the test. */
function site(
  answers: Partial<FaviconDiscoveryServiceInterface>,
): FaviconDiscoveryServiceInterface {
  return {
    fetchDuckDuckGoIconUrl: () => Effect.succeed(null),
    fetchPageHtml: () => Effect.succeed(null),
    fetchManifest: () => Effect.succeed(null),
    fetchFaviconData: () => Effect.succeed(PNG),
    verifyFaviconUrl: () => Effect.succeed(false),
    ...answers,
  };
}

it("gives the icon of the page while a slower lookup still runs", async () => {
  let guessStopped = false;
  const discovery = site({
    // The page comes after the start of the other lookups.
    fetchPageHtml: () =>
      Effect.delay(
        Effect.succeed('<link rel="icon" href="/logo.png">'),
        "10 millis",
      ),
    verifyFaviconUrl: () =>
      Effect.onInterrupt(Effect.never, () =>
        Effect.sync(() => {
          guessStopped = true;
        }),
      ),
  });

  const result = await Effect.runPromise(
    fetchFaviconExhaustive({ discovery, domain: "example.com" }).pipe(
      Effect.timeout(2_000),
    ),
  );

  expect(result).toMatchObject({
    favicon_url: "https://example.com/logo.png",
    faviconData: PNG,
  });
  expect(guessStopped).toBe(true);
});

it("gives the best icon that it has when the time is over", async () => {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const discovery = site({
    fetchPageHtml: () => Effect.never,
    fetchManifest: () =>
      Effect.succeed({ icons: [{ src: "/manifest-icon.png" }] }),
  });

  const result = Effect.runPromise(
    fetchFaviconExhaustive({
      discovery,
      domain: "example.com",
      timeoutMs: 10_000,
    }),
  );
  await vi.advanceTimersByTimeAsync(10_000);

  expect(await result).toMatchObject({
    favicon_url: "https://example.com/manifest-icon.png",
  });
});

it("ignores a manifest that is not valid", async () => {
  const discovery = site({
    fetchManifest: () => Effect.succeed({ icons: [null, { src: 1 }] } as never),
    fetchDuckDuckGoIconUrl: () =>
      Effect.succeed("https://icons.example.com/icon.png"),
  });

  expect(
    await Effect.runPromise(
      fetchFaviconExhaustive({ discovery, domain: "example.com" }),
    ),
  ).toMatchObject({ favicon_url: "https://icons.example.com/icon.png" });
});
