// @vitest-environment happy-dom
// @vitest-environment-options { "url": "https://www.reddit.com/r/books/" }
import { describe, expect, it, vi } from "vitest";
import { RedditInjectionLogic } from "./reddit-injection-logic";

function createLogic() {
  const connection = Promise.withResolvers<void>();
  const notifyWhenCustomElementDefined = vi.fn(() => connection.promise);
  const captureError = vi.fn();
  const logic = new RedditInjectionLogic({
    services: {},
    storage: {},
    globalLogic: {},
    bgModules: {
      webExtension: { notifyWhenCustomElementDefined },
      errorHandling: { events: { emitDetached: captureError } },
    },
    initialInputs: {},
  } as never);
  return { logic, connection, notifyWhenCustomElementDefined, captureError };
}

describe("RedditInjectionLogic", () => {
  it("reports a failed connection while the page is open", async () => {
    const { logic, connection, captureError } = createLogic();
    await logic.initialize();
    connection.reject(new Error("no receiver"));
    await vi.waitFor(() => expect(logic.state.connectState).toBe("error"));

    expect(captureError).toHaveBeenCalledTimes(1);
    await logic.cleanup();
  });

  it("does not report a connection that fails after the page closes", async () => {
    const setup = createLogic();
    await setup.logic.initialize();
    expect(setup.notifyWhenCustomElementDefined).toHaveBeenCalledTimes(1);

    await setup.logic.cleanup();
    setup.connection.reject(new Error("no receiver"));
    await setup.connection.promise.catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(setup.captureError).not.toHaveBeenCalled();
  });
});
