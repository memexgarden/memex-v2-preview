// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { WebAppRouteKeyboardShortcutsLogic } from "./web-app-route-keyboard-shortcuts-logic";

function createLogic(options: { isReadyPostNeeded?: boolean } = {}) {
  const initialize = vi.fn(async () => undefined);
  const captureError = vi.fn();
  const showError = vi.fn();
  const routeReadyAnnouncement = {
    isNeeded: vi.fn(() => options.isReadyPostNeeded ?? true),
    post: vi.fn(),
  };
  const logic = new WebAppRouteKeyboardShortcutsLogic({
    routeReadyAnnouncement,
    keyboardShortcuts: { initialize },
    bgModules: { errorHandling: { events: { emitDetached: captureError } } },
    events: { emitDetached: showError },
  } as never);
  return { logic, initialize, captureError, showError, routeReadyAnnouncement };
}

describe("WebAppRouteKeyboardShortcutsLogic", () => {
  it("announces the route once after it has painted", async () => {
    const { logic, routeReadyAnnouncement } = createLogic();
    await logic.initialize();
    expect(routeReadyAnnouncement.isNeeded).toHaveBeenCalledWith(
      window.location.pathname,
    );
    expect(routeReadyAnnouncement.post).not.toHaveBeenCalled();
    await vi.waitFor(() =>
      expect(routeReadyAnnouncement.post).toHaveBeenCalledTimes(1),
    );
    await logic.cleanup();
  });

  it("does not announce a route that needs no announcement", async () => {
    const frame = vi.spyOn(window, "requestAnimationFrame");
    const { logic, initialize } = createLogic({ isReadyPostNeeded: false });
    await logic.initialize();

    expect(frame).not.toHaveBeenCalled();
    expect(initialize).toHaveBeenCalledTimes(1);
    await logic.cleanup();
    frame.mockRestore();
  });

  it("does not announce a route that closes before its first frame", async () => {
    const { logic, routeReadyAnnouncement } = createLogic();
    await logic.initialize();
    await logic.cleanup();

    await new Promise((painted) =>
      window.requestAnimationFrame(() => setTimeout(painted, 20)),
    );
    expect(routeReadyAnnouncement.post).not.toHaveBeenCalled();
  });

  it("reports and shows a failed start", async () => {
    const { logic, initialize, captureError, showError } = createLogic();
    initialize.mockRejectedValueOnce(new Error("no sorensen"));
    await logic.initialize();
    await vi.waitFor(() => expect(showError).toHaveBeenCalledTimes(1));

    expect(captureError).toHaveBeenCalledTimes(1);
    await logic.cleanup();
  });

  it("reports a failed start without a message after the route closes", async () => {
    const { logic, initialize, captureError, showError } = createLogic();
    const start = Promise.withResolvers<undefined>();
    initialize.mockReturnValueOnce(start.promise);
    const initialized = logic.initialize();
    await vi.waitFor(() => expect(initialize).toHaveBeenCalled());
    const closed = logic.cleanup();
    start.reject(new Error("no sorensen"));
    // A close during the start cancels the initialization.
    await Promise.allSettled([initialized, closed]);

    await vi.waitFor(() => expect(captureError).toHaveBeenCalledTimes(1));
    expect(showError).not.toHaveBeenCalled();
  });
});
