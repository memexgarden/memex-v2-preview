import { afterEach, describe, expect, it, vi } from "vitest";
import { createToolSession } from "./test-tool-session";
import { YoutubeToolLandingLogic } from "./youtube-tool-landing-logic";

function createLogic() {
  const session = createToolSession();
  const logic = new YoutubeToolLandingLogic({
    initialInputs: {
      mode: "transcript",
      window: session.window,
      loadWebPlatform: session.loadWebPlatform,
    },
  });
  return { logic, session };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("YoutubeToolLandingLogic", () => {
  it("starts an anonymous session", async () => {
    const { logic, session } = createLogic();

    await logic.initialize();

    expect(session.bgModules.auth.ensureAnonymousUser).toHaveBeenCalledOnce();
    expect(logic.state.sessionState).toBe("success");
  });

  it("records why the session did not start", async () => {
    vi.spyOn(console, "warn").mockReturnValue(undefined);
    const { logic, session } = createLogic();
    session.loadWebPlatform.mockRejectedValue(new Error("offline"));

    await logic.initialize();

    expect(logic.state).toMatchObject({
      sessionState: "error",
      sessionError: "offline",
    });
  });
});
