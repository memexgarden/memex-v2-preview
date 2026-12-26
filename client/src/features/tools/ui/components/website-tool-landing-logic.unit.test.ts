import { afterEach, describe, expect, it, vi } from "vitest";
import { LANDING_DEMO_WEB_SOURCE_URL } from "@/features/demo-mode/types";
import { openToolPage } from "./test-tool-session";
import { WebsiteToolLandingLogic } from "./website-tool-landing-logic";

const TOOL_PATH = "/tools/website-annotate-export";
const OPEN_LINK_PATH = `${TOOL_PATH}?openUrl=${encodeURIComponent(LANDING_DEMO_WEB_SOURCE_URL)}`;

afterEach(() => {
  vi.restoreAllMocks();
});

describe("WebsiteToolLandingLogic", () => {
  it("only starts a session when the address has no link", async () => {
    const page = await openToolPage(TOOL_PATH);
    const logic = new WebsiteToolLandingLogic({ initialInputs: page });

    await logic.initialize();

    expect(await page.currentUserId()).toBe(page.userId);
    expect(await page.library()).toEqual([]);
    expect(page.window.location.pathname).toBe(TOOL_PATH);
  }, 30000);

  it("saves the link of the address and opens the reader", async () => {
    const page = await openToolPage(OPEN_LINK_PATH);
    const logic = new WebsiteToolLandingLogic({ initialInputs: page });

    await logic.initialize();

    const library = await page.library();
    expect(library).toEqual([
      {
        id: expect.any(String),
        type: "web",
        url: LANDING_DEMO_WEB_SOURCE_URL,
      },
    ]);
    expect(page.window.location.pathname).toBe(`/read/${library[0].id}`);
  }, 30000);

  it("saves no link for an account that signs in after the session starts", async () => {
    vi.spyOn(console, "warn").mockReturnValue(undefined);
    const page = await openToolPage(OPEN_LINK_PATH);
    const logic = new WebsiteToolLandingLogic({
      initialInputs: {
        ...page,
        loadWebPlatform: async () => {
          const { bgModules } = await page.loadWebPlatform();
          return {
            bgModules: {
              errorHandling: bgModules.errorHandling,
              pageInteractions: bgModules.pageInteractions,
              auth: {
                ensureAnonymousUser: async () => {
                  const user = await bgModules.auth.ensureAnonymousUser();
                  await page.signInOtherAccount();
                  return user;
                },
              },
            },
          };
        },
      },
    });

    await logic.initialize();

    expect(page.capturedErrors).toMatchObject([
      {
        type: "captureError",
        options: { context: "Failed to open a link in the website tool" },
      },
    ]);
    expect(await page.library()).toEqual([]);
    expect(page.window.location.pathname).toBe(TOOL_PATH);
    expect(logic.state.isAutoOpening).toBe(false);
  }, 30000);

  it("shows the form with an error when the session does not start", async () => {
    vi.spyOn(console, "warn").mockReturnValue(undefined);
    const page = await openToolPage(OPEN_LINK_PATH);
    const logic = new WebsiteToolLandingLogic({
      initialInputs: {
        ...page,
        loadWebPlatform: () => Promise.reject(new Error("offline")),
      },
    });

    await logic.initialize();

    expect(logic.state).toMatchObject({
      isAutoOpening: false,
      sessionState: "error",
      error: "Unable to initialize the reader. Please try again.",
    });
    expect(await page.library()).toEqual([]);
  }, 30000);
});
