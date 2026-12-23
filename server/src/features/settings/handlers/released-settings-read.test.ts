import { expect, it, onTestFinished } from "vitest";
import { UsersStorage } from "@app/common/features/users/storage/users-storage";
import { createTestBackend } from "../../core/tests/api";
import { createCaller } from "../../core/tests/leaving-caller";
import { RequestCancelledError } from "../../core/utils/boundary-effect";
import { CurrentUserSettingsLogic } from "../logic/current-user-settings-logic";
import { SettingsStorage } from "../storage/settings-storage";
import {
  getCurrentUserSettings,
  getCurrentUserSettingsOptions,
} from "./get-current-user-settings";

it("stops the settings read when the caller leaves, and answers a caller that stays", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const user = await backend.createUser();
  const open = () =>
    createCaller({
      backend,
      userId: user.id,
      buildDeps: (db) => {
        const logic = new CurrentUserSettingsLogic({
          storage: {
            user: new UsersStorage({ storage: db }),
            settings: new SettingsStorage({ db }),
            openRouterCredentials: {
              getCredentialStatus: async () => ({ configured: false }),
            },
          } as never,
          services: { providerRuntime: undefined } as never,
          mcpRuntimeWorkflow: {
            listActiveClientSourcesForUser: async () => [],
          },
        });
        return { currentUserSettingsWorkflow: { createLogic: () => logic } };
      },
    });
  const read = ({ call }: ReturnType<typeof open>) =>
    call(getCurrentUserSettings, {}, getCurrentUserSettingsOptions);

  const leaving = open();
  const left = await leaving.leaveDuringFirstAnswer(() => read(leaving));
  expect(await left.outcome).toBeInstanceOf(RequestCancelledError);
  left.release();

  const staying = open();
  const { settings } = (await read(staying)) as {
    settings: { aiChat: { config: { selectedModelDetails: unknown } } };
  };
  expect(settings.aiChat.config.selectedModelDetails).toBeInstanceOf(Array);
  // The settings row, then the details of the selected models.
  expect(staying.queries).toHaveLength(2);
  expect(leaving.queries).toHaveLength(1);
});
