import { describe, expect, it } from "vitest";
import { getSearchPlaceholder } from "./search-placeholder";

const PAGE_SEARCH = {
  isOverlaySelect: false,
  isPhoneLayout: true,
  mobileSearchPlaceholder: undefined,
  pageScopeContentEntityId: "page-1",
  selectedContentScope: "page",
} as const;

describe("search placeholder", () => {
  it("names the page only while the search covers a page that is open", () => {
    expect(getSearchPlaceholder(PAGE_SEARCH)).toBe("Search this page");
    expect(
      getSearchPlaceholder({
        ...PAGE_SEARCH,
        selectedContentScope: "all",
      }),
    ).toBe("Search or paste urls");
    expect(
      getSearchPlaceholder({
        ...PAGE_SEARCH,
        pageScopeContentEntityId: undefined,
      }),
    ).toBe("Search or paste urls");
  });

  it("keeps the texts for picking references", () => {
    expect(
      getSearchPlaceholder({ ...PAGE_SEARCH, isOverlaySelect: true }),
    ).toBe("Search & Select references");
    expect(
      getSearchPlaceholder({
        ...PAGE_SEARCH,
        mobileSearchPlaceholder: "search or select to insert",
      }),
    ).toBe("search or select to insert");
  });
});
