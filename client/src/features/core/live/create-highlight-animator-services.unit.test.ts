import { afterEach, expect, it, vi } from "vitest";
import { createHighlightAnimatorServices } from "./create-highlight-animator-services";

afterEach(() => {
  vi.unstubAllGlobals();
});

it("loads a page with a fetch that refuses another receiver, as in a browser", async () => {
  // Node takes each receiver, so the check of the browser is here.
  vi.stubGlobal("fetch", async function (this: unknown, url: string) {
    if (this !== undefined && this !== globalThis) {
      throw new TypeError(
        "Failed to execute 'fetch' on 'Window': Illegal invocation",
      );
    }
    return new Response(`Page of ${url}`);
  });
  const { proxy } = createHighlightAnimatorServices();
  const url = "https://memex.garden/";

  const frame = await proxy.fetchFrameHtml(url, new AbortController().signal);
  const resource = await proxy.fetchResource(url);

  expect(await frame.text()).toBe(`Page of ${url}`);
  expect(await resource.text()).toBe(`Page of ${url}`);
});
