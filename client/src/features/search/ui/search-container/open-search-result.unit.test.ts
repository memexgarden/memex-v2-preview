// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getSearchResultLinkUrl,
  openSearchResult,
  type OpenSearchResultContext,
} from "./open-search-result";

const SITE_URL = "https://example.com/article";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)";
const ANDROID = "Mozilla/5.0 (Linux; Android 16; Pixel 10)";

const webPage = { id: "page-1", type: "web", url: SITE_URL };
const highlight = {
  id: "note-1",
  type: "annotation",
};

const context = (
  overrides: Partial<OpenSearchResultContext> = {},
): OpenSearchResultContext =>
  ({
    displayContext: "dashboard",
    dashboardViewType: "desktop",
    globalLogic: {
      state: {
        contentEntities: { [webPage.id]: webPage },
        referencesByContentEntityId: {
          [highlight.id]: { contentEntityIds: [webPage.id] },
        },
        user: { id: "user-1" },
      },
    },
    runtimeConfig: {},
    ...overrides,
  }) as never;

const linkPath = (
  entity: object,
  overrides?: Partial<OpenSearchResultContext>,
) => getSearchResultLinkUrl(entity as never, context(overrides));

const useBrowser = (userAgent: string) =>
  vi.stubGlobal("navigator", { userAgent, platform: "", maxTouchPoints: 5 });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe("where a saved web page opens", () => {
  it("opens in the reader on a computer without the extension", () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);

    openSearchResult(webPage as never, {
      ...context(),
      mobileBrowser: { openUrl: vi.fn() } as never,
    });

    expect(open).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/\/read\/page-1$/),
      "_blank",
    );
    expect(linkPath(webPage)).toMatch(/\/read\/page-1$/);
  });

  it("opens in the reader from the notes sidebar, which gives no view type", () => {
    expect(linkPath(highlight, { dashboardViewType: undefined })).toMatch(
      /\/read\/note-1$/,
    );
  });

  it("opens in the reader in a narrow window and from a note on the page", () => {
    expect(linkPath(webPage, { dashboardViewType: "mobileTablet" })).toMatch(
      /\/read\/page-1$/,
    );
    expect(linkPath(highlight)).toMatch(/\/read\/note-1$/);
  });

  it("opens the site when the extension can show the annotations there", () => {
    const marker = document.createElement("div");
    marker.id = "memex-installed";
    document.body.append(marker);

    expect(linkPath(webPage)).toBe(SITE_URL);
  });

  it.each([IPHONE, ANDROID])("opens the site in the browser of %s", (agent) => {
    useBrowser(agent);

    expect(linkPath(webPage)).toBe(SITE_URL);
  });

  it.each(["phone", "desktop"])(
    "opens the site in the %s app",
    (deviceType) => {
      const openUrl = vi.fn();
      vi.stubGlobal("__memexHostEnvironment", {
        presentation: deviceType === "phone" ? "touch" : "web",
        deviceType,
        capabilities: {
          nativeShell: true,
          nativeOAuth: false,
          nativePurchases: false,
          nativeRestorePurchases: false,
          nativeShare: false,
          nativeBrowser: true,
        },
      });

      openSearchResult(webPage as never, {
        ...context(),
        mobileBrowser: { openUrl } as never,
      });

      expect(openUrl).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ url: SITE_URL }),
      );
    },
  );

  it("opens the site from a shared page and outside the dashboard", () => {
    expect(linkPath(webPage, { isSharedPage: true })).toBe(SITE_URL);
    expect(linkPath(webPage, { displayContext: undefined })).toBe(SITE_URL);
  });

  it("opens the site of a page that is not saved, and of a video", () => {
    expect(linkPath({ ...webPage, unsaved: true })).toBe(SITE_URL);
    expect(
      linkPath({ id: "video-1", type: "youtube", video_id: "abc" }),
    ).toContain("youtube.com");
  });
});
