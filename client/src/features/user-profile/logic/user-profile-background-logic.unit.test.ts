import { expect, it, vi } from "vitest";
import {
  holdCloudCalls,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";

type App = Awaited<ReturnType<typeof setupSharedReadApp>>;
type Module = App["modules"]["userProfile"];

const image = { bytesBase64: "aW1hZ2U=", mimeType: "image/webp" };

const profileChanges = [
  [
    "update-user-profile",
    (module: Module) => module.updateUserProfile({ displayName: "Ada" }),
  ],
  [
    "sync-x-profile",
    (module: Module) => module.syncXProfile({ providerToken: "x-token" }),
  ],
  ["unlink-x-profile", (module: Module) => module.unlinkXProfile()],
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
    const changed = change(app.module);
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
    const changed = change(app.module);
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
    const changed = change(app.module);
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

it.each([...profileChanges, ...uploads])(
  "reports a refused change to the caller (%s)",
  async (name, change) => {
    const app = await openApp();
    const refused = new Error("Refused");
    app.cloud.setMockResponse(name, async () => {
      throw refused;
    });

    await expect(change(app.module)).rejects.toBe(refused);
    expect(app.report).not.toHaveBeenCalled();
  },
  30000,
);

it.each(uploads)(
  "keeps an uploaded picture when this device cannot store it (%s)",
  async (name, upload) => {
    const app = await openApp();
    const answer = { mimeType: "image/webp" };
    app.cloud.setMockResponse(name, answer);
    const full = new Error("Storage is full");
    const store = vi
      .spyOn(app.storage.imageSupport, "cacheImage")
      .mockRejectedValueOnce(full);

    expect(await upload(app.module)).toEqual(answer);
    expect(app.sentTokens).toEqual([app.first.access_token]);
    expect(store).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        url: expect.stringContaining(app.firstUser.id),
        ...image,
      }),
    );
    expect(app.report).toHaveBeenCalledExactlyOnceWith(full, {
      context: "user-profile:cache-uploaded-image",
      errorClass: "yellow",
    });
  },
  30000,
);
