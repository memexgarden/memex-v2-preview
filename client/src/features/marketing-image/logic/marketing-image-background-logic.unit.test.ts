import { expect, it, vi } from "vitest";
import { FetchMarketingImageService } from "../services/fetch-marketing-image-service";
import { MarketingImageBackgroundLogic } from "./marketing-image-background-logic";

const WEBSITE_URL = "https://memex.garden/pricing";
const IMAGE_PATH = "/public/files/images/hero.webp";

function openWebsite() {
  const response = Promise.withResolvers<Response>();
  const fetch = vi.fn(
    (_url: string, init?: { signal?: AbortSignal }): Promise<Response> => {
      init?.signal?.addEventListener("abort", () =>
        response.reject(init.signal?.reason),
      );
      return response.promise;
    },
  );
  const logic = new MarketingImageBackgroundLogic({
    images: new FetchMarketingImageService({
      fetch: fetch as unknown as typeof globalThis.fetch,
    }),
  });
  return { logic, fetch, response };
}

it("stops the request of an image when its view closes", async () => {
  const { logic, fetch } = openWebsite();
  const view = new AbortController();

  const image = logic.fetchImage(
    { url: IMAGE_PATH, websiteUrl: WEBSITE_URL },
    { signal: view.signal },
  );
  expect(fetch.mock.calls[0]?.[0]).toBe(
    "https://memex.garden/public/files/images/hero.webp",
  );
  const signal = fetch.mock.calls[0]?.[1]?.signal;
  expect(signal?.aborted).toBe(false);
  view.abort(new Error("The view closed"));

  await expect(image).rejects.toThrow("The view closed");
  expect(signal?.aborted).toBe(true);
});

it("returns the bytes and the type of a website image", async () => {
  const { logic, response } = openWebsite();
  const image = logic.fetchImage({ url: IMAGE_PATH, websiteUrl: WEBSITE_URL });
  response.resolve(
    new Response(new Uint8Array([82, 73, 70, 70]), {
      headers: { "content-type": "image/webp; charset=binary" },
    }),
  );

  await expect(image).resolves.toEqual({
    bytesBase64: "UklGRg==",
    mimeType: "image/webp",
  });
});

it("refuses an image of another website", async () => {
  const { logic, fetch } = openWebsite();

  await expect(
    logic.fetchImage({
      url: "https://example.com/images/a.png",
      websiteUrl: WEBSITE_URL,
    }),
  ).rejects.toThrow("Unsupported marketing image URL");
  expect(fetch).not.toHaveBeenCalled();
});
