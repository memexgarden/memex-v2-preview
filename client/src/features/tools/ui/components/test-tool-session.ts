import { vi } from "vitest";
import type { ToolWebPlatform } from "../../types";

/** A page window and a web platform for the tests of the tool pages. */
export function createToolSession(href = "https://memex.test/tools/tool") {
  const window = {
    // A browser also takes a relative link here, which a URL object refuses.
    location: { href, search: new URL(href).search },
    history: { state: null, replaceState: vi.fn() },
  } as unknown as Window;
  const bgModules = {
    auth: { ensureAnonymousUser: vi.fn(async () => null) },
    pageInteractions: {
      saveContentEntity: vi.fn(async () => ({ id: "content-1" })),
      getCurrentUserLibraryEntryIdForContentId: vi.fn(async () => "entry-1"),
    },
  } as unknown as ToolWebPlatform["bgModules"];
  return {
    window,
    bgModules,
    loadWebPlatform: vi.fn(async () => ({ bgModules })),
  };
}
