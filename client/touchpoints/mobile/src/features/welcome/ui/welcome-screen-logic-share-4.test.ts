import { Effect } from "effect";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import type { WelcomeScreenLogicProps } from "./welcome-screen-state";
import {
  emptyShareIntent,
  setupWelcomeScreenTest,
} from "./test-welcome-screen-setup";

const NOW = Date.parse("2026-03-01T10:00:00Z");
const DASHBOARD =
  "http://127.0.0.1:3000/dashboard?mobileApp=1&mobilePlatform=ios&mobileOauthCallbackUrl=memex%3A%2F%2Fauth%2Fcallback";
const KEY = { dataUrl: "memexShareKey" };

const base64Url = (value: unknown) =>
  btoa(JSON.stringify(value))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
const sessionFor = (userId: string): AuthSessionPayload => ({
  accessToken: [
    base64Url({ alg: "none" }),
    base64Url({ sub: userId, iss: "http://127.0.0.1:54321/api/v1/auth" }),
    "signature",
  ].join("."),
  refreshToken: "refresh",
  expiresAt: NOW / 1000 + 3600,
  tokenType: "bearer",
  providerToken: null,
  providerRefreshToken: null,
});
const urlShare = (webUrl: string | null, text: string | null = null) => ({
  hasShareIntent: true,
  shareIntent: {
    ...emptyShareIntent,
    webUrl,
    text,
    type: webUrl ? ("weburl" as const) : ("text" as const),
  },
});

const fileShare = (fileName: string) => ({
  hasShareIntent: true,
  shareIntent: {
    ...emptyShareIntent,
    type: "media" as const,
    files: [
      {
        path: `file:///${fileName}`,
        mimeType: "image/png",
        fileName,
        size: 1,
        width: null,
        height: null,
        duration: null,
      },
    ],
  },
});

type Test = Awaited<ReturnType<typeof setup>>;
const created: { logic: { cleanup: () => Promise<void> } }[] = [];
const settle = async (t: Pick<Test, "flush">) => {
  for (let index = 0; index < 12; index++) await t.flush();
};

const loadMain = (t: Test) => {
  const { handleWebViewLoadEnd } = t.viewModel();
  handleWebViewLoadEnd({
    nativeEvent: { url: DASHBOARD, canGoBack: false, canGoForward: false },
  } as unknown as Parameters<typeof handleWebViewLoadEnd>[0]);
};
function deferred<T>() {
  let resolve = (_value: T) => {};
  let reject = (_error: unknown) => {};
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** `user`: a session for this user id, `null` for signed out, `false` for an auth state that is not known yet. */
async function setup(
  options: {
    inputs?: Partial<WelcomeScreenLogicProps>;
    user?: string | null | false;
    initialize?: boolean;
  } = {},
) {
  const t = await setupWelcomeScreenTest({
    initialize: false,
    inputs: options.inputs,
  });
  const { services } = t.app;
  vi.spyOn(services.mobileContentScript, "fetch").mockReturnValue(
    new Promise(() => undefined),
  );
  const sendLink = vi
    .spyOn(services.welcomeCloud, "saveContentEntity")
    .mockReturnValue(new Promise(() => undefined));
  const user = options.user === undefined ? "u1" : options.user;
  if (user !== false) {
    t.app.globalLogic.plugins.auth.setNativeAuthSession(
      user ? sessionFor(user) : null,
    );
  }
  if (options.initialize !== false) await t.logic.initialize();
  await settle(t);
  const result = {
    ...t,
    sendLink,
    /** Gives new inputs to the Logic, as a render of the screen does. */
    receive: async (changes: Partial<WelcomeScreenLogicProps>) => {
      t.logic.receiveInputs(t.nextInputs(changes));
      await settle(t);
    },
    signIn: async (userId: string) => {
      t.app.globalLogic.plugins.auth.setNativeAuthSession(sessionFor(userId));
      await settle(t);
    },
  };
  created.push(result);
  return result;
}

// The first test of a file loads the app modules: a busy machine needs time.
vi.setConfig({ testTimeout: 30_000 });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(async () => {
  await Promise.all(created.splice(0).map((t) => t.logic.cleanup()));
  vi.useRealTimers();
});

const IMAGE_URL = "https://example.com/pic.png";
const PLACEHOLDER = expect.stringMatching(/^pending-mobile-image-fetch:/);
const cloudImage = {
  kind: "image" as const,
  value: "data:image/png;base64,BBB",
  mimeType: "image/png",
  fileName: "pic.png",
};
type ImageUpload = ReturnType<
  Test["app"]["services"]["welcomeCloud"]["saveSharedImageUrl"]
>;

/** A key share of an image URL whose upload ends when the test resolves it. */
async function sharedImage(options: { user?: string | null } = {}) {
  const t = await setup({ inputs: { searchParams: KEY }, user: options.user });
  const upload = deferred<Awaited<ImageUpload>>();
  const save = vi
    .spyOn(t.app.services.welcomeCloud, "saveSharedImageUrl")
    .mockReturnValue(upload.promise);
  await t.receive(urlShare(IMAGE_URL));
  const [item] = t.logic.state.forwardedShareItems;
  const placeholderId = item?.kind === "image-placeholder" ? item.id : "";
  return { t, upload, save, placeholderId };
}

describe("WelcomeScreenLogic shared image URLs", () => {
  it("forwards a placeholder first and the saved image when the upload ends", async () => {
    const { t, upload, save, placeholderId } = await sharedImage();
    expect(t.logic.state).toMatchObject({
      currentWebViewUrl: DASHBOARD,
      forwardedShareItems: [{ kind: "image-placeholder", id: PLACEHOLDER }],
      sharedSavePage: null,
      childWebViewState: null,
    });
    expect(t.resetShareIntent).toHaveBeenCalledTimes(1);
    const placeholderNonce = t.logic.state.forwardedShareNonce;
    loadMain(t);
    await settle(t);
    expect(t.scriptsFor("main")).toHaveLength(1);
    expect(t.scriptsFor("main")[0]).toContain('"kind":"image-placeholder"');
    upload.resolve(cloudImage);
    await settle(t);
    expect(t.logic.state.forwardedShareItems).toEqual([
      { ...cloudImage, placeholderId, recipientUserId: "u1" },
    ]);
    expect(t.logic.state.forwardedShareNonce).not.toBe(placeholderNonce);
    expect(t.scriptsFor("main")).toHaveLength(2);
    expect(t.scriptsFor("main")[1]).toContain(
      `"placeholderId":"${placeholderId}"`,
    );
    expect(t.scriptsFor("main")[1]).toContain("data:image/png;base64,BBB");
    expect(save.mock.calls).toHaveLength(1);
    expect(save.mock.calls[0][0]).toEqual({
      url: IMAGE_URL,
      functionsUrl: "http://127.0.0.1:54321/functions/v1",
      publishableKey: "",
      authSession: sessionFor("u1"),
    });
  });

  it("forwards the URL and records the error when the upload fails", async () => {
    const { t, upload, placeholderId } = await sharedImage();
    upload.reject(new Error("upload failed"));
    await settle(t);
    expect(t.logic.state.forwardedShareItems).toEqual([
      {
        kind: "url",
        value: IMAGE_URL,
        placeholderId,
        recipientUserId: "u1",
      },
    ]);
    expect(t.capturedErrors()).toEqual([new Error("upload failed")]);
  });

  it("forwards the URL when the upload found no image", async () => {
    const { t, upload, placeholderId } = await sharedImage();
    upload.resolve(null);
    await settle(t);
    expect(t.logic.state.forwardedShareItems).toEqual([
      { kind: "url", value: IMAGE_URL, placeholderId, recipientUserId: "u1" },
    ]);
    expect(t.capturedErrors()).toEqual([]);
  });

  it("forwards the URL without an upload when signed out", async () => {
    const { t, save } = await sharedImage({ user: null });
    expect(t.logic.state.forwardedShareItems).toEqual([
      { kind: "url", value: IMAGE_URL, placeholderId: PLACEHOLDER },
    ]);
    expect(save).not.toHaveBeenCalled();
  });

  it("refreshes a session without an expiry before the upload", async () => {
    const t = await setup({ inputs: { searchParams: KEY } });
    t.app.globalLogic.plugins.auth.setNativeAuthSession({
      ...sessionFor("u1"),
      expiresAt: null,
    });
    const refreshed = {
      ...sessionFor("u1"),
      refreshToken: "refresh-2",
      expiresAt: NOW / 1000 + 7200,
    };
    const refresh = vi
      .spyOn(t.app.services.nativeOAuth, "refreshAuthSession")
      .mockResolvedValue(refreshed);
    const save = vi
      .spyOn(t.app.services.welcomeCloud, "saveSharedImageUrl")
      .mockResolvedValue(cloudImage);
    await t.receive(urlShare(IMAGE_URL));
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][0].authSession).toEqual(refreshed);
    expect(t.app.globalLogic.plugins.auth.state.currentAuthSession).toEqual(
      refreshed,
    );
    expect(t.logic.state.forwardedShareItems).toEqual([
      { ...cloudImage, placeholderId: PLACEHOLDER, recipientUserId: "u1" },
    ]);
  });

  it("cancels the placeholder when the account changes during the upload", async () => {
    const { t, upload, placeholderId } = await sharedImage();
    loadMain(t);
    await settle(t);
    await t.signIn("u2");
    expect(t.logic.state.forwardedShareItems).toEqual([]);
    expect(t.scriptsFor("main")).toHaveLength(2);
    expect(t.scriptsFor("main")[1]).toContain(
      `{"kind":"image-cancelled","id":"${placeholderId}"}`,
    );
    upload.resolve(cloudImage);
    await settle(t);
    // The late result is dropped: nothing more reaches the page.
    expect(t.logic.state.forwardedShareItems).toEqual([]);
    expect(t.scriptsFor("main")).toHaveLength(2);
    expect(t.capturedErrors()).toEqual([
      new Error("Your sign-in changed. Share the image again."),
    ]);
  });

  it("reports a late upload failure without forwarding the URL after cleanup", async () => {
    const { t, upload, placeholderId } = await sharedImage();
    await t.logic.cleanup();
    const error = new Error("upload failed");
    upload.reject(error);
    await settle(t);
    expect(t.capturedErrors()).toEqual([error]);
    expect(t.logic.state.forwardedShareItems).toEqual([
      { kind: "image-placeholder", id: placeholderId },
    ]);
    expect(t.scriptsFor("main")).toEqual([]);
  });

  it("does not forward the upload result after cleanup", async () => {
    const { t, upload, placeholderId } = await sharedImage();
    await t.logic.cleanup();
    upload.resolve(cloudImage);
    await settle(t);
    expect(t.logic.state.forwardedShareItems).toEqual([
      { kind: "image-placeholder", id: placeholderId },
    ]);
    expect(t.scriptsFor("main")).toEqual([]);
  });

  it("leaves the preload script without the placeholder as soon as the account changes", async () => {
    const { t } = await sharedImage();
    const preload = () =>
      t.viewModel().webViewInjectedJavaScriptBeforeContentLoaded;
    expect(preload()).toContain("image-placeholder");
    t.app.globalLogic.plugins.auth.setNativeAuthSession(sessionFor("u2"));
    // The state still holds the placeholder until the reaction runs.
    expect(t.logic.state.forwardedShareItems).toHaveLength(1);
    expect(preload()).not.toContain("image-placeholder");
    await settle(t);
    expect(t.logic.state.forwardedShareItems).toEqual([]);
    expect(preload()).not.toContain("image-cancelled");
  });
});

describe("WelcomeScreenLogic forwarded share payload", () => {
  it("injects each forwarded payload once into the Memex page of the main web view", async () => {
    const t = await setup({ inputs: { searchParams: KEY } });
    vi.spyOn(t.app.services.nativeSharedFile, "readAsDataUrl").mockReturnValue(
      Effect.succeed("data:image/png;base64,AAA"),
    );
    await t.receive(fileShare("a.png"));
    loadMain(t);
    await settle(t);
    const firstNonce = t.logic.state.forwardedShareNonce;
    expect(t.scriptsFor("main")).toHaveLength(1);
    expect(t.scriptsFor("main")[0]).toContain(
      `if (location.origin === "http://127.0.0.1:3000")`,
    );
    expect(t.scriptsFor("main")[0]).toContain(`"nonce":"${firstNonce}"`);
    expect(
      t.viewModel().webViewInjectedJavaScriptBeforeContentLoaded,
    ).toContain("data:image/png;base64,AAA");
    // A new load of a Memex page does not repeat the same payload.
    t.openPage("http://127.0.0.1:3000/settings");
    await settle(t);
    expect(t.logic.state.isWebViewLoaded).toBe(false);
    loadMain(t);
    await settle(t);
    expect(t.logic.state.isWebViewLoaded).toBe(true);
    expect(t.scriptsFor("main")).toHaveLength(1);
    await t.receive(fileShare("b.png"));
    loadMain(t);
    await settle(t);
    expect(t.logic.state.forwardedShareNonce).not.toBe(firstNonce);
    expect(t.scriptsFor("main")).toHaveLength(2);
    expect(t.scriptsFor("child")).toEqual([]);
  });
});
