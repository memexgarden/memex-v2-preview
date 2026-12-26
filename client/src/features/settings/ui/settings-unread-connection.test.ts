import { expect, it } from "vitest";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import { setupLogicTest } from "@/features/core/tests/full-application";
import { setupChatAccounts } from "@/features/ai-chat/ui/test-fixtures/ai-chat-accounts-app";
import { SettingsLogic } from "./logic";

it("closes the connection dialog and shows why the page has no new settings", async () => {
  const app = await setupChatAccounts();
  const { bgModules, globalLogic } = app;
  const failures: unknown[] = [];
  bgModules.errorHandling.events.listen((event) => {
    if (event.type === "captureError") failures.push(event.options?.context);
  });
  const { logic } = await setupLogicTest(
    {},
    () =>
      new SettingsLogic({
        services: app.uiServices,
        bgModules,
        globalLogic,
        storage: {} as never,
        initialInputs: {
          events: globalLogic.events,
          uiCapabilities: createAppUICapabilities(),
          userProfileImageService: {
            convertImage: async ({ file }) => file,
            readFileAsBase64: async () => "",
          },
        },
      }),
  );
  failures.length = 0;
  await logic.onAiProviderConnected();
  expect(logic.state.aiRuntimeError).toBeNull();
  expect(failures).toEqual([]);

  logic.openAiProviderConnection("openrouter");
  app.services.aiRuntime!.listConnections = async () => {
    throw new TypeError("Failed to fetch");
  };

  await logic.onAiProviderConnected();

  expect(logic.state).toMatchObject({
    aiProviderConnectionDialog: null,
    aiProviderConnectedState: "success",
    aiRuntimeError:
      "Your account is connected, but Memex could not load its settings. Reload this page.",
  });
  expect(failures).toEqual(["settings-ai-provider-connected-refresh-failed"]);
}, 30_000);
