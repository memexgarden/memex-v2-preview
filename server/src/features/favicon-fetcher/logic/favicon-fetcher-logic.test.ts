import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import type { FaviconDiscoveryServiceInterface } from "@app/common/features/favicons/services/types";
import { FaviconFetcherLogic } from "./favicon-fetcher-logic";

const PNG = btoa("\x89PNG\r\n\x1a\n");

function setup(discovery: Partial<FaviconDiscoveryServiceInterface> = {}) {
  const saveFavicon = vi.fn(() => Effect.void);
  const requestedUrls: string[] = [];
  const logic = new FaviconFetcherLogic({
    storage: { saveFavicon } as never,
    logger: { warn: vi.fn() } as never,
    discovery: {
      fetchDuckDuckGoIconUrl: () => Effect.succeed(null),
      fetchPageHtml: () => Effect.succeed(null),
      fetchManifest: () => Effect.succeed(null),
      fetchFaviconData: (url) => {
        requestedUrls.push(url);
        return Effect.succeed(PNG);
      },
      verifyFaviconUrl: () => Effect.succeed(false),
      ...discovery,
    },
  });
  return { logic, saveFavicon, requestedUrls };
}

describe("FaviconFetcherLogic", () => {
  it("saves the icon that the page names", async () => {
    const { logic, saveFavicon, requestedUrls } = setup({
      fetchPageHtml: () => Effect.succeed('<link rel="icon" href="/logo.png">'),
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
      fetchPageHtml: () =>
        Effect.succeed(
          '<link rel="icon" href="https://169.254.169.254/icon.png">',
        ),
      fetchDuckDuckGoIconUrl: () =>
        Effect.succeed("https://localhost/icon.png"),
    });

    const result = await Effect.runPromise(
      logic.fetch({ domain: "example.com" }),
    );

    expect(result).toEqual({ status: "not-found", domain: "example.com" });
    expect(requestedUrls).toEqual([]);
    expect(saveFavicon).not.toHaveBeenCalled();
  });
});
