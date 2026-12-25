import { expect, it, onTestFinished } from "vitest";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import { setupLogicTest } from "@/features/core/tests/full-application";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { installFakeChromeRuntime } from "@/features/web-extension-rpc/utils/test-fixtures/chrome-ports";
import { WebExtensionRpcTransport } from "@/features/web-extension-rpc/utils/transports/web-extension";
import {
  createRpcClient,
  createRpcServer,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { SettingsLogic } from "./logic";

/** The profile settings. The background cannot be reached for the image cache. */
async function openProfile() {
  const app = await setupSharedReadApp();
  const { cloud, globalLogic, modules } = app;
  for (const name of ["upload-user-avatar", "upload-user-banner"] as const)
    cloud.setMockResponse(name, async () => ({}));
  cloud.setMockResponse("sync-x-profile", async () => ({
    profile: {
      bio: "X bio",
      twitterHandle: "xhandle",
      profileImageUrl: "https://pbs.twimg.com/ada.png",
    },
  }));
  installFakeChromeRuntime({
    onBeforeConnect: () => {
      throw new Error("The background stopped");
    },
  });
  const server = new WebExtensionRpcTransport({});
  const client = new WebExtensionRpcTransport({});
  const { imageSupport } = modules;
  const unregister = createRpcServer(server, { imageSupport });
  onTestFinished(() => {
    unregister();
    client.destroy();
    server.destroy();
  });
  const { imageSupport: remoteImageSupport } =
    createRpcClient<BackgroundModuleRemoteInterfaces>(client);
  const bgModules: BackgroundModuleRemoteInterfaces = Object.create(
    app.bgModules,
    { imageSupport: { value: remoteImageSupport } },
  );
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
            readFileAsBase64: async () => "aW1hZ2U=",
          },
        },
      }),
  );
  await logic.beginUserProfileEdit({
    ...globalLogic.state.user!,
    name: "Ada",
    memexHandle: "adalovelace",
  });
  failures.length = 0;
  return { logic, failures };
}

const photo = new File(["image"], "photo.png", { type: "image/png" });

it.each<[string, (logic: SettingsLogic) => Promise<void>]>([
  ["profile picture", (logic) => logic.uploadUserAvatarFile(photo)],
  ["banner", (logic) => logic.uploadUserBannerFile(photo)],
  ["X profile", (logic) => logic.fetchProfileFromX()],
])(
  "shows a saved %s as saved when the image cache is not reset",
  async (_name, save) => {
    const page = await openProfile();

    await save(page.logic);

    expect(page.logic.state).toMatchObject({
      profileEditError: null,
      showSavedMessage: true,
    });
    expect(page.failures).toEqual(["settings-reset-cached-image"]);
  },
  30000,
);
