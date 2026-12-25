import { readFile } from "node:fs/promises";
import { expect, it, onTestFinished } from "vitest";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import { setupLogicTest } from "@/features/core/tests/full-application";
import { watchCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import {
  answerOutside,
  runOnTestServer,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { installFakeChromeRuntime } from "@/features/web-extension-rpc/utils/test-fixtures/chrome-ports";
import { WebExtensionRpcTransport } from "@/features/web-extension-rpc/utils/transports/web-extension";
import {
  createRpcClient,
  createRpcServer,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { SettingsLogic } from "./logic";

runOnTestServer();

const REPO = "../../../../..";
const readRepoFile = (path: string) =>
  readFile(new URL(`${REPO}/${path}`, import.meta.url));
/** A public picture, with its source in the README beside it. */
const picture = await readRepoFile("testing/e2e/files/sun-in-x-ray.webp");
/** The profile that the X API gave for the public account of NASA. */
const { outcome } = JSON.parse(
  (
    await readRepoFile(
      "server/src/features/twitter/testing/captures/x-api-user-NASA.json",
    )
  ).toString(),
);
const xProfile: Record<
  "id" | "name" | "username" | "description" | "profile_image_url",
  string
> = JSON.parse(outcome.body).data;

/** The profile settings. The background cannot be reached for the image cache. */
async function openProfile() {
  const app = await setupSharedReadApp();
  const { firstUser, globalLogic, modules, sql } = app;
  const { storedFiles } = watchCloudCalls(app);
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
            readFileAsBase64: async (file) =>
              Buffer.from(await file.arrayBuffer()).toString("base64"),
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
  return {
    logic,
    failures,
    /** X itself is a double, which answers only with the picture. */
    linkX: async () => {
      await sql.query(
        "insert into auth.identities (id, provider, provider_id, user_id, identity_data) values ($1, 'x', $2, $3, $4)",
        [
          crypto.randomUUID(),
          xProfile.id,
          firstUser.id,
          JSON.stringify(xProfile),
        ],
      );
      await answerOutside({
        address: xProfile.profile_image_url.replace("_normal", "_400x400"),
        body: picture,
        contentType: "image/webp",
      });
    },
    storedFiles: () => storedFiles(firstUser.id),
    storedXProfile: async () => {
      const { rows } = await sql.query<{ profile: unknown }>(
        "select metadata->'x_com' as profile from public.user_public_profiles where user_id = $1",
        [firstUser.id],
      );
      return rows[0].profile;
    },
  };
}

const photo = new File([picture], "photo.webp", { type: "image/webp" });

/** Only the reset of the image cache fails, after the server saved the change. */
function expectSavedWithReport(page: Awaited<ReturnType<typeof openProfile>>) {
  expect(page.logic.state).toMatchObject({
    profileEditError: null,
    showSavedMessage: true,
  });
  expect(page.failures).toEqual(["settings-reset-cached-image"]);
}

it.each<[string, string, (logic: SettingsLogic) => Promise<void>]>([
  ["profile picture", "avatar", (logic) => logic.uploadUserAvatarFile(photo)],
  ["banner", "banner", (logic) => logic.uploadUserBannerFile(photo)],
])(
  "shows a saved %s as saved when the image cache is not reset",
  async (_name, fileName, save) => {
    const page = await openProfile();

    await save(page.logic);

    expect(await page.storedFiles()).toEqual([
      {
        name: expect.stringContaining(fileName),
        bytes: picture.toString("base64"),
        mimeType: "image/webp",
      },
    ]);
    expectSavedWithReport(page);
  },
  30_000,
);

it("shows a saved X profile as saved when the image cache is not reset", async () => {
  const page = await openProfile();
  await page.linkX();

  await page.logic.fetchProfileFromX();

  expect(await page.storedXProfile()).toMatchObject({
    handle: xProfile.username.toLowerCase(),
  });
  expect(await page.storedFiles()).toEqual([
    {
      name: expect.stringContaining("avatar"),
      bytes: picture.toString("base64"),
      mimeType: "image/webp",
    },
  ]);
  expect(page.logic.state).toMatchObject({
    editBio: xProfile.description,
    editTwitterHandle: xProfile.username.toLowerCase(),
  });
  expectSavedWithReport(page);
}, 30_000);
