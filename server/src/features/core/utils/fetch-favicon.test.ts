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
    fetchDuckDuckGoIconUrl: async () => null,
    fetchPageHtml: async () => null,
    fetchManifest: async () => null,
    fetchFaviconData: async () => PNG,
    verifyFaviconUrl: async () => false,
    ...answers,
  };
}

it("gives the icon of the page while a slower lookup still runs", async () => {
  let guessStopped = false;
  const discovery = site({
    fetchPageHtml: async () => '<link rel="icon" href="/logo.png">',
    verifyFaviconUrl: (_url, signal) =>
      new Promise((resolve) => {
        signal?.addEventListener("abort", () => {
          guessStopped = true;
          resolve(false);
        });
      }),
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
    fetchPageHtml: (_url, signal) =>
      new Promise((resolve) => {
        signal?.addEventListener("abort", () => resolve(null));
      }),
    fetchManifest: async () => ({ icons: [{ src: "/manifest-icon.png" }] }),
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
    fetchManifest: async () => ({ icons: [null, { src: 1 }] }) as never,
    fetchDuckDuckGoIconUrl: async () => "https://icons.example.com/icon.png",
  });

  expect(
    await Effect.runPromise(
      fetchFaviconExhaustive({ discovery, domain: "example.com" }),
    ),
  ).toMatchObject({ favicon_url: "https://icons.example.com/icon.png" });
});
