import { afterEach, describe, expect, it, vi } from "vitest";
import { openToolPage } from "./test-tool-session";
import { YoutubeToolLandingLogic } from "./youtube-tool-landing-logic";

const TOOL_PATH = "/tools/youtube-transcriber";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("YoutubeToolLandingLogic", () => {
  it("starts an anonymous session", async () => {
    const page = await openToolPage(TOOL_PATH);
    const logic = new YoutubeToolLandingLogic({
      initialInputs: { ...page, mode: "transcript" },
    });

    await logic.initialize();

    expect(await page.currentUserId()).toBe(page.userId);
    expect(logic.state.sessionState).toBe("success");
  }, 30000);

  it("records why the session did not start", async () => {
    vi.spyOn(console, "warn").mockReturnValue(undefined);
    const page = await openToolPage(TOOL_PATH);
    const logic = new YoutubeToolLandingLogic({
      initialInputs: {
        ...page,
        mode: "transcript",
        loadWebPlatform: () => Promise.reject(new Error("offline")),
      },
    });

    await logic.initialize();

    expect(await page.currentUserId()).toBeUndefined();
    expect(logic.state).toMatchObject({
      sessionState: "error",
      sessionError: "offline",
    });
  }, 30000);
});
