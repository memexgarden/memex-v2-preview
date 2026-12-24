// @vitest-environment happy-dom
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { UserDoc } from "@app/common/features/users/types";
import {
  buildTestUser,
  setupGlobalUILogicTest,
} from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
import { ErrorBoxLogic } from "./error-box-logic";

/** The error box of the real global UI Logic. The auth service is a double. */
async function setup() {
  const refresh = Promise.withResolvers<UserDoc | null>();
  const refreshCurrentUser = vi.fn(() => refresh.promise);
  const { globalLogic, services, bgModules, capturedErrors } =
    await setupGlobalUILogicTest({
      initialUser: buildTestUser(),
      remote: { auth: { refreshCurrentUser } },
    });
  const openWindow = vi.spyOn(window, "open").mockReturnValue(null);
  const logic = new ErrorBoxLogic({
    services,
    bgModules,
    storage: {} as never,
    events: globalLogic.events,
    initialInputs: {
      readUser: () => globalLogic.state.user,
    } as never,
  });
  onTestFinished(() => logic.cleanup());
  await logic.initialize();
  return { logic, refresh, globalLogic, openWindow, capturedErrors };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ErrorBoxLogic help desk", () => {
  it("opens one window when the user clicks again during the wait", async () => {
    const { logic, refresh, openWindow } = await setup();

    const clicks = [logic.openHelpDesk(), logic.openHelpDesk()];
    refresh.resolve(buildTestUser({ featurebaseJwtToken: "token-1" }));
    await Promise.all(clicks);

    expect(openWindow.mock.calls).toEqual([
      ["https://help.memex.garden/?jwt=token-1"],
    ]);
  });

  it("reports a failed account read one time", async () => {
    const { logic, refresh, openWindow, capturedErrors } = await setup();

    const opening = logic.openHelpDesk();
    refresh.reject(new Error("Failed to fetch"));
    await opening;

    expect(openWindow).not.toHaveBeenCalled();
    expect(logic.state.errors.map(({ message }) => message)).toEqual([
      "Could not open support. Please try again.",
    ]);
    await vi.waitFor(() =>
      expect(capturedErrors).toMatchObject([
        {
          type: "captureError",
          options: { context: "error-box:open-help-desk", errorClass: "red" },
        },
      ]),
    );
  });

  it("does not sign another account in to the help desk", async () => {
    const { logic, refresh, globalLogic, openWindow } = await setup();

    const opening = logic.openHelpDesk();
    globalLogic.acceptAuthenticatedUser(buildTestUser({ id: "user-2" }));
    refresh.resolve(buildTestUser({ featurebaseJwtToken: "token-1" }));
    await opening;

    expect(openWindow).not.toHaveBeenCalled();
  });

  it("opens nothing after the error box closes", async () => {
    const { logic, refresh, openWindow, capturedErrors } = await setup();

    const opening = logic.openHelpDesk();
    await logic.cleanup();
    refresh.resolve(buildTestUser({ featurebaseJwtToken: "token-1" }));
    await opening;

    expect(openWindow).not.toHaveBeenCalled();
    expect(capturedErrors).toEqual([]);
  });
});
