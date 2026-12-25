import { expect, it, vi } from "vitest";
import { setupDashboard } from "@/features/dashboard/ui/test-fixtures/dashboard-page";
import { SettingsComponent } from "./index";

it("closes settings that could not be loaded", async () => {
  const app = await setupDashboard({ isNotLoaded: true });
  const goOnline = app.failRequests("memex_get_current_user_settings");
  app.globalLogic.acceptAuthenticatedUser({
    ...app.firstUser,
    settings: undefined,
  });
  await app.globalLogic.plugins.settings.loadSettings().catch(() => undefined);
  const onClose = vi.fn();
  app.render(
    <SettingsComponent
      {...app.context}
      globalState={app.globalLogic.state}
      initialRoute={undefined}
      onClose={onClose}
    />,
  );
  await app.waitUntilShown("Could not load your settings.");

  document
    .querySelector<HTMLElement>("button[aria-label='Close settings']")!
    .click();

  expect(onClose).toHaveBeenCalledOnce();
  goOnline();
}, 120_000);
