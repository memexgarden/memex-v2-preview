import { Effect } from "effect";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { FaviconDiscoveryServiceInterface } from "@app/common/features/favicons/services/types";
import { FaviconFetcherLogic } from "./favicon-fetcher-logic";

const PNG = btoa("\x89PNG\r\n\x1a\n");

function setup(discovery: Partial<FaviconDiscoveryServiceInterface> = {}) {
  const saveFavicon = vi.fn(async () => undefined);
  const requestedUrls: string[] = [];
  const logic = new FaviconFetcherLogic({
    storage: { saveFavicon } as never,
    logger: { warn: vi.fn() } as never,
    discovery: {
      fetchDuckDuckGoIconUrl: async () => null,
      fetchPageHtml: async () => null,
      fetchManifest: async () => null,
      fetchFaviconData: async (url) => {
        requestedUrls.push(url);
        return PNG;
      },
      verifyFaviconUrl: async () => false,
      ...discovery,
    },
  });
  return { logic, saveFavicon, requestedUrls };
}

describe("FaviconFetcherLogic", () => {
  it("saves the icon that the page names", async () => {
    const { logic, saveFavicon, requestedUrls } = setup({
      fetchPageHtml: async () => '<link rel="icon" href="/logo.png">',
    });

    const result = await Effect.runPromise(
      logic.fetch({ domain: "news.example.com" }),
    );

    expect(result).toMatchObject({
      status: "success",
      domain: "example.com",
      favicon_url: "https://example.com/logo.png",
      mimeType: "image/png",
    });
    expect(requestedUrls).toEqual(["https://example.com/logo.png"]);
    expect(saveFavicon).toHaveBeenCalledWith(
      "news.example.com",
      expect.objectContaining({ favicon_url: "https://example.com/logo.png" }),
    );
  });

  it("does not request an icon at an internal address", async () => {
    const { logic, saveFavicon, requestedUrls } = setup({
      fetchPageHtml: async () =>
        '<link rel="icon" href="https://169.254.169.254/icon.png">',
      fetchDuckDuckGoIconUrl: async () => "https://localhost/icon.png",
    });

    const result = await Effect.runPromise(
      logic.fetch({ domain: "example.com" }),
    );

    expect(result).toEqual({ status: "not-found", domain: "example.com" });
    expect(requestedUrls).toEqual([]);
    expect(saveFavicon).not.toHaveBeenCalled();
  });

  it("gives the icon of the page while a slower lookup still runs", async () => {
    let guessStopped = false;
    const { logic } = setup({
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
      logic.fetch({ domain: "example.com" }).pipe(Effect.timeout(2_000)),
    );

    expect(result).toMatchObject({
      status: "success",
      favicon_url: "https://example.com/logo.png",
    });
    expect(guessStopped).toBe(true);
  });

  it("gives the best icon that it has after ten seconds", async () => {
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const { logic } = setup({
      fetchPageHtml: (_url, signal) =>
        new Promise((resolve) => {
          signal?.addEventListener("abort", () => resolve(null));
        }),
      fetchManifest: async () => ({ icons: [{ src: "/manifest-icon.png" }] }),
    });

    const result = Effect.runPromise(logic.fetch({ domain: "example.com" }));
    await vi.advanceTimersByTimeAsync(10_000);

    expect(await result).toMatchObject({
      status: "success",
      favicon_url: "https://example.com/manifest-icon.png",
    });
  });

  it("ignores a manifest that is not valid", async () => {
    const { logic } = setup({
      fetchManifest: async () => ({ icons: [null, { src: 1 }] }) as never,
      fetchDuckDuckGoIconUrl: async () => "https://icons.example.com/icon.png",
    });

    expect(
      await Effect.runPromise(logic.fetch({ domain: "example.com" })),
    ).toMatchObject({
      status: "success",
      favicon_url: "https://icons.example.com/icon.png",
    });
  });
});
