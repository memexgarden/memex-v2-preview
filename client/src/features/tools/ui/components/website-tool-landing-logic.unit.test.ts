import { afterEach, describe, expect, it, vi } from "vitest";
import { createToolSession } from "./test-tool-session";
import { WebsiteToolLandingLogic } from "./website-tool-landing-logic";

const TOOL_PAGE = "https://memex.test/tools/website";
const OPEN_LINK_PAGE = `${TOOL_PAGE}?openUrl=${encodeURIComponent("https://example.com/post")}`;

function createLogic(href: string) {
  const session = createToolSession(href);
  const logic = new WebsiteToolLandingLogic({
    initialInputs: {
      window: session.window,
      loadWebPlatform: session.loadWebPlatform,
    },
  });
  return { logic, session };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("WebsiteToolLandingLogic", () => {
  it("only starts a session when the address has no link", async () => {
    const { logic, session } = createLogic(TOOL_PAGE);

    await logic.initialize();

    expect(session.bgModules.auth.ensureAnonymousUser).toHaveBeenCalledOnce();
    expect(
      session.bgModules.pageInteractions.saveContentEntity,
    ).not.toHaveBeenCalled();
    expect(session.window.location.href).toBe(TOOL_PAGE);
  });

  it("saves the link of the address and opens the reader", async () => {
    const { logic, session } = createLogic(OPEN_LINK_PAGE);

    await logic.initialize();

    expect(
      session.bgModules.pageInteractions.saveContentEntity,
    ).toHaveBeenCalledExactlyOnceWith({
      data: {
        url: "https://example.com/post",
        title: "https://example.com/post",
      },
    });
    expect(session.window.location.href).toBe("/read/entry-1");
  });

  it("shows the form with an error when the session does not start", async () => {
    vi.spyOn(console, "warn").mockReturnValue(undefined);
    const { logic, session } = createLogic(OPEN_LINK_PAGE);
    session.loadWebPlatform.mockRejectedValue(new Error("offline"));

    await logic.initialize();

    expect(logic.state).toMatchObject({
      isAutoOpening: false,
      sessionState: "error",
      error: "Unable to initialize the reader. Please try again.",
    });
  });
});
