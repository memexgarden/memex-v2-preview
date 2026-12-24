import { describe, expect, it, onTestFinished, vi } from "vitest";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { ErrorBoxLogic } from "./error-box-logic";

const PROFILE_READ = "memex_get_page_user_profile";
const TIMEOUT_MS = 30_000;

/** The error box of the real app, with the help desk tokens in the database. */
async function setup() {
  const app = await setupSharedReadApp();
  const { globalLogic, sql, firstUser, secondUser } = app;
  for (const [user, token] of [
    [firstUser, "token-1"],
    [secondUser, "token-2"],
  ] as const) {
    await sql.query(
      "update public.user_profiles set featurebase_jwt_token = $2 where id = $1",
      [user.id, token],
    );
  }
  const openWindow = vi.spyOn(window, "open").mockReturnValue(null);
  const logic = new ErrorBoxLogic({
    services: app.uiServices,
    bgModules: app.bgModules,
    storage: {} as never,
    events: globalLogic.events,
    initialInputs: { readUser: () => globalLogic.state.user } as never,
  });
  onTestFinished(() => logic.cleanup());
  await logic.initialize();
  return {
    ...app,
    logic,
    openWindow,
    helpDeskReports: () =>
      app.capturedErrors.filter(
        (event) =>
          event.type === "captureError" &&
          event.options?.context === "error-box:open-help-desk",
      ),
  };
}

describe("ErrorBoxLogic help desk", () => {
  it(
    "opens one window when the user clicks again during the wait",
    async () => {
      const { logic, holdNext, openWindow } = await setup();
      const profile = holdNext(PROFILE_READ);

      const clicks = [logic.openHelpDesk(), logic.openHelpDesk()];
      await profile.reached;
      profile.release();
      await Promise.all(clicks);

      expect(openWindow.mock.calls).toEqual([
        ["https://help.memex.garden/?jwt=token-1"],
      ]);
    },
    TIMEOUT_MS,
  );

  it(
    "reports a failed account read one time",
    async () => {
      const { logic, holdNext, openWindow, helpDeskReports } = await setup();
      const profile = holdNext(PROFILE_READ);

      const opening = logic.openHelpDesk();
      await profile.reached;
      profile.fail(new TypeError("Failed to fetch"));
      await opening;

      expect(openWindow).not.toHaveBeenCalled();
      expect(logic.state.errors.map(({ message }) => message)).toEqual([
        "Could not open support. Please try again.",
      ]);
      await vi.waitFor(() => expect(helpDeskReports()).toHaveLength(1));
    },
    TIMEOUT_MS,
  );

  it(
    "does not sign another account in to the help desk",
    async () => {
      const { logic, openWindow, ...app } = await setup();
      const profile = app.holdNext(PROFILE_READ);

      const opening = logic.openHelpDesk();
      await profile.reached;
      await app.switchTo(app.second);
      app.globalLogic.acceptAuthenticatedUser(app.secondUser);
      profile.release();
      await opening;

      expect(openWindow).not.toHaveBeenCalled();
    },
    TIMEOUT_MS,
  );

  it(
    "opens nothing after the error box closes",
    async () => {
      const { logic, holdNext, openWindow, helpDeskReports } = await setup();
      const profile = holdNext(PROFILE_READ);

      const opening = logic.openHelpDesk();
      await profile.reached;
      await logic.cleanup();
      profile.release();
      await opening;

      expect(openWindow).not.toHaveBeenCalled();
      expect(helpDeskReports()).toEqual([]);
    },
    TIMEOUT_MS,
  );
});
