import { expect, it, vi } from "vitest";
import {
  holdCloudCalls,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";

type App = Awaited<ReturnType<typeof setupSharedReadApp>>;
type Module = App["modules"]["userProfile"];
type Change = (module: Module, expectedUserId: string) => Promise<unknown>;

const image = { bytesBase64: "aW1hZ2U=", mimeType: "image/webp" };

const xChanges = [
  [
    "sync-x-profile",
    (module: Module, expectedUserId: string) =>
      module.syncXProfile({ providerToken: "x-token", expectedUserId }),
  ],
  [
    "unlink-x-profile",
    (module: Module, expectedUserId: string) =>
      module.unlinkXProfile({ expectedUserId }),
  ],
] as const satisfies (readonly [string, Change])[];

const profileChanges = [
  [
    "update-user-profile",
    (module: Module) => module.updateUserProfile({ displayName: "Ada" }),
  ],
  ...xChanges,
] as const;

const uploads = [
  ["upload-user-avatar", (module: Module) => module.uploadUserAvatar(image)],
  ["upload-user-banner", (module: Module) => module.uploadUserBanner(image)],
] as const;

/** Two accounts over a real database. Only the server functions are doubles. */
async function openApp() {
  const app = await setupSharedReadApp();
  const report = vi
    .spyOn(app.services.errorHandling, "captureError")
    .mockImplementation(() => undefined);
  const sentTokens: (string | undefined)[] = [];
  const { call } = app.cloud;
  app.cloud.call = (name, data, options) => {
    sentTokens.push(options?.accessToken);
    return call(name, data, options);
  };
  return { ...app, module: app.modules.userProfile, report, sentTokens };
}

it.each(profileChanges)(
  "returns the changed profile of the account that asked (%s)",
  async (name, change) => {
    const app = await openApp();
    const requests = holdCloudCalls(app.cloud, name);
    const changed = change(app.module, app.firstUser.id);
    const { reply } = await requests.next();
    await app.sql.query(
      "update public.user_public_profiles set display_name = 'Ada' where user_id = $1",
      [app.firstUser.id],
    );
    reply.resolve({ success: true });

    expect(await changed).toMatchObject({
      success: true,
      user: { id: app.firstUser.id, name: "Ada" },
    });
    expect(app.report).not.toHaveBeenCalled();
  },
  30000,
);

it.each(profileChanges)(
  "gives the next account nothing of a change that it did not ask for (%s)",
  async (name, change) => {
    const app = await openApp();
    const requests = holdCloudCalls(app.cloud, name);
    const changed = change(app.module, app.firstUser.id);
    const { reply } = await requests.next();

    await app.switchTo(app.second);
    reply.resolve({ success: true });

    expect((await changed).user?.id).not.toBe(app.secondUser.id);
    expect(app.sentTokens).toEqual([app.first.access_token]);
  },
  30000,
);

it.each(profileChanges)(
  "keeps a saved change when the profile cannot be read again (%s)",
  async (name, change) => {
    const app = await openApp();
    const requests = holdCloudCalls(app.cloud, name);
    const changed = change(app.module, app.firstUser.id);
    const { reply } = await requests.next();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const read = app.holdNext("user_profiles");
    reply.resolve({ success: true });
    await read.reached;
    read.fail(new Error("offline"));

    expect(await changed).toEqual({ success: true, user: null });
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
    expect(app.report).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
      context: "user-profile:read-saved-profile",
      errorClass: "yellow",
    });
  },
  30000,
);

it.each(xChanges)(
  "sends no change of an earlier account for the account now signed in (%s)",
  async (name, change) => {
    const app = await openApp();
    const requests = holdCloudCalls(app.cloud, name);
    await app.switchTo(app.second);

    await expect(change(app.module, app.firstUser.id)).rejects.toThrow(
      "Your account changed.",
    );
    expect(requests.calls).toEqual([]);
  },
  30000,
);

it.each([...profileChanges, ...uploads])(
  "reports a refused change to the caller (%s)",
  async (name, change) => {
    const app = await openApp();
    const refused = new Error("Refused");
    app.cloud.setMockResponse(name, async () => {
      throw refused;
    });

    await expect(change(app.module, app.firstUser.id)).rejects.toBe(refused);
    expect(app.report).not.toHaveBeenCalled();
  },
  30000,
);

it.each(uploads)(
  "uploads a picture for the account that chose it (%s)",
  async (name, upload) => {
    const app = await openApp();
    const requests = holdCloudCalls(app.cloud, name);
    const uploaded = upload(app.module);
    const { input, reply } = await requests.next();

    await app.switchTo(app.second);
    const answer = { mimeType: image.mimeType };
    reply.resolve(answer);

    expect(await uploaded).toEqual(answer);
    expect(input).toEqual(image);
    expect(app.sentTokens).toEqual([app.first.access_token]);
    expect(app.report).not.toHaveBeenCalled();
  },
  30000,
);
