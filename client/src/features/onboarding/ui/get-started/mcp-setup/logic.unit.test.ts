import { expect, it, onTestFinished } from "vitest";
import { hydrateUserSettingsFromStorage } from "@app/common/features/core/utils/settings/user-settings-serialization";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { McpSetupStepLogic } from "./logic";

/** The step of the first of two accounts, with the real background and database. */
async function openStep() {
  const app = await setupSharedReadApp();
  const { sql, storage, bgModules } = app;
  const logic = new McpSetupStepLogic({
    bgModules,
    initialInputs: { userId: app.first.user.id },
  });
  await logic.initialize();
  onTestFinished(() => logic.cleanup());
  const getSettings = storage.user.getUserSettingsForSettingsRoute;
  return {
    ...app,
    logic,
    /** Holds the answer of the next key read. */
    holdKeyRead: () => {
      const reached = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      storage.user.getUserSettingsForSettingsRoute = async (userId) => {
        storage.user.getUserSettingsForSettingsRoute = getSettings;
        const settings = await getSettings.call(storage.user, userId);
        reached.resolve();
        await release.promise;
        return settings;
      };
      return { reached: reached.promise, release: release.resolve };
    },
    storedKey: async (userId: string) => {
      const { rows } = await sql.query<{ settings: Record<string, unknown> }>(
        "select settings from public.user_profiles where id = $1",
        [userId],
      );
      return (
        hydrateUserSettingsFromStorage(rows[0].settings).mcpServer.config
          .apiKey || null
      );
    },
  };
}

it("makes one key and shows the stored key the next time", async () => {
  const { logic, first, storedKey } = await openStep();
  logic.selectProvider("openclaw");
  await expect
    .poll(() => logic.state.apiKeyState, { timeout: 10_000 })
    .toBe("success");
  const key = logic.state.apiKey;
  expect(key).toBe(await storedKey(first.user.id));

  logic.retryLoadApiKey();
  await expect
    .poll(() => logic.state.apiKeyState, { timeout: 10_000 })
    .toBe("success");
  expect(logic.state.apiKey).toBe(key);
}, 30000);

it("makes no key after the step closes", async () => {
  const { logic, first, holdKeyRead, storedKey } = await openStep();
  const read = holdKeyRead();
  logic.selectProvider("openclaw");
  await read.reached;
  await logic.cleanup();
  read.release();
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect(await storedKey(first.user.id)).toBeNull();
}, 30000);

it("keeps the key of an account that signs in during the read", async () => {
  const step = await openStep();
  await step.switchTo(step.second);
  const { apiKey } = await step.bgModules.settings.generateMcpApiKey();
  await step.switchTo(step.first);
  const read = step.holdKeyRead();
  step.logic.selectProvider("openclaw");
  await read.reached;

  await step.switchTo(step.second);
  read.release();
  await expect
    .poll(() => step.logic.state.apiKeyState, { timeout: 10_000 })
    .toBe("error");

  expect(await step.storedKey(step.second.user.id)).toBe(apiKey);
  expect(step.logic.state.apiKey).toBeNull();
}, 30000);
