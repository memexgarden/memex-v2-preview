// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { ReadRouteLogic } from "./read-route-logic";

describe("ReadRouteLogic", () => {
  it("keeps only the query parameters of the host page when the route id changes", async () => {
    const navigate = vi.fn();
    const logic = new ReadRouteLogic({
      hostQueryParams: ["hostTitle"],
      loadImportUrlToLibrary: async () => ({
        importUrlToLibrary: async () => ({ libraryEntryId: "entry-1" }),
      }),
      initialInputs: {
        targetKind: "externalUrl",
        targetUrl: "https://example.com/article",
        targetMode: "notes",
        pageInteractions: {},
        search: {},
        locationSearch: "?hostTitle=Hello&other=1",
        navigate,
      },
    } as never);
    await logic.initialize();
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledTimes(1));

    const [path, options] = navigate.mock.calls[0];
    const url = new URL(path, "https://memex.test");
    expect(url.pathname).toContain("entry-1");
    expect(url.searchParams.get("hostTitle")).toBe("Hello");
    expect(url.searchParams.has("other")).toBe(false);
    expect(options).toEqual({ replace: true });
    await logic.cleanup();
  });
});
