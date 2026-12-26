import { Effect } from "effect";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import type { ShareIntentFile } from "expo-share-intent";
import type { WelcomeScreenLogicProps } from "./welcome-screen-state";
import {
  emptyShareIntent,
  setupWelcomeScreenTest,
} from "./test-welcome-screen-setup";

const NOW = Date.parse("2026-03-01T10:00:00Z");
const DASHBOARD =
  "http://127.0.0.1:3000/dashboard?mobileApp=1&mobilePlatform=ios&mobileOauthCallbackUrl=memex%3A%2F%2Fauth%2Fcallback";
const KEY = { dataUrl: "memexShareKey" };
const ID = expect.stringMatching(/^mobile-save-url:/);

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

const image = (name: string, mimeType = "image/png"): ShareIntentFile => ({
  path: `file:///${name}`,
  mimeType,
  fileName: name,
  size: 1,
  width: null,
  height: null,
  duration: null,
});
const fileShare = (files: ShareIntentFile[], webUrl: string | null = null) => ({
  hasShareIntent: true,
  shareIntent: { ...emptyShareIntent, webUrl, files, type: "media" as const },
});
const dataUrlOf = (name: string) => `data:image/png;base64,${name}`;
const forwarded = (name: string, mimeType = "image/png") => ({
  recipientUserId: "u1",
  kind: "image",
  value: dataUrlOf(`file:///${name}`),
  fileName: name,
  mimeType,
});
const withReads = (t: Test) =>
  vi
    .spyOn(t.app.services.nativeSharedFile, "readAsDataUrl")
    .mockImplementation((path) => Effect.succeed(dataUrlOf(path)));

describe("WelcomeScreenLogic shared files", () => {
  it("forwards a shared image to the dashboard once the dashboard loaded", async () => {
    const t = await setup({ inputs: { searchParams: KEY } });
    const reads = withReads(t);
    const initial = { ...t.logic.state };
    await t.receive(fileShare([image("a.png")]));
    expect(t.logic.state).toEqual({
      ...initial,
      currentWebViewUrl: DASHBOARD,
      forwardedShareItems: [forwarded("a.png")],
      forwardedShareNonce: ID,
    });
    expect(reads.mock.calls).toEqual([["file:///a.png"]]);
    expect(t.resetShareIntent).toHaveBeenCalledTimes(1);
    expect(t.scriptsFor("main")).toEqual([]);
    loadMain(t);
    await settle(t);
    const [script] = t.scriptsFor("main");
    expect(t.scriptsFor("main")).toHaveLength(1);
    expect(script).toContain(
      'if (location.origin === "http://127.0.0.1:3000")',
    );
    expect(script).toContain('"kind":"image"');
    expect(script).toContain(`"nonce":"${t.logic.state.forwardedShareNonce}"`);
    expect(script).toContain("__MEMEX_MOBILE_PENDING_SHARE__");
    expect(t.webViewCalls.every((call) => call.surface === "main")).toBe(true);
  });

  it.each([false, null] as const)(
    "withholds local photos from preload and injection until sign-in (%s)",
    async (user) => {
      const t = await setup({ inputs: { searchParams: KEY }, user });
      withReads(t);
      await t.receive(fileShare([image("private.png")]));
      const preload = () =>
        t.viewModel().webViewInjectedJavaScriptBeforeContentLoaded;
      expect(preload()).not.toContain("private.png");
      loadMain(t);
      await settle(t);
      const scripts = () =>
        t.scriptsFor("main").filter((script) => script.includes("private.png"));
      expect(scripts()).toHaveLength(0);
      await t.signIn("first");
      expect(scripts()).toHaveLength(1);
      expect(scripts()[0]).toContain('"recipientUserId":"first"');
      expect(preload()).toContain('"recipientUserId":"first"');
      await t.signIn("second");
      expect(preload()).not.toContain("private.png");
      expect(scripts()).toHaveLength(1);
    },
  );

  it("reads the images in order, skips other files and drops the URL of a mixed share", async () => {
    const t = await setup({ inputs: { searchParams: KEY } });
    const reads = withReads(t);
    const pdf = image("doc.pdf", "application/pdf");
    await t.receive(
      fileShare(
        [image("a.png"), pdf, image("b.png"), image("c.jpg", "image/jpeg")],
        "https://example.com/u",
      ),
    );
    expect(reads.mock.calls).toEqual([
      ["file:///a.png"],
      ["file:///b.png"],
      ["file:///c.jpg"],
    ]);
    expect(t.logic.state).toMatchObject({
      currentWebViewUrl: DASHBOARD,
      forwardedShareItems: [
        forwarded("a.png"),
        forwarded("b.png"),
        forwarded("c.jpg", "image/jpeg"),
      ],
      sharedSavePage: null,
      childWebViewState: null,
    });
    expect(t.resetShareIntent).toHaveBeenCalledTimes(1);
  });

  it("drops an image whose read failed and forwards the others", async () => {
    const t = await setup({ inputs: { searchParams: KEY } });
    vi.spyOn(t.app.services.nativeSharedFile, "readAsDataUrl")
      .mockReturnValueOnce(Effect.fail(new Error("gone")))
      .mockReturnValue(Effect.succeed("data:image/png;base64,OK"));
    await t.receive(fileShare([image("a.png"), image("b.png")]));
    expect(t.logic.state.forwardedShareItems).toEqual([
      { ...forwarded("b.png"), value: "data:image/png;base64,OK" },
    ]);
    expect(t.resetShareIntent).toHaveBeenCalledTimes(1);
  });

  it("opens the dashboard but forwards nothing for files that are not images", async () => {
    const t = await setup({ inputs: { searchParams: KEY } });
    const reads = withReads(t);
    await t.receive(fileShare([image("doc.pdf", "application/pdf")]));
    expect(reads).not.toHaveBeenCalled();
    expect(t.logic.state).toMatchObject({
      currentWebViewUrl: DASHBOARD,
      forwardedShareItems: [],
      forwardedShareNonce: undefined,
    });
    expect(t.resetShareIntent).not.toHaveBeenCalled();
  });

  it("ignores a repeat of a file share while it reads and after it finished", async () => {
    const t = await setup({ inputs: { searchParams: KEY } });
    const read = deferred<string>();
    const reads = vi
      .spyOn(t.app.services.nativeSharedFile, "readAsDataUrl")
      .mockReturnValue(Effect.promise(() => read.promise));
    await t.receive(fileShare([image("a.png")]));
    await t.receive({
      shareIntent: {
        ...emptyShareIntent,
        files: [image("a.png")],
        type: "media",
      },
    });
    expect(reads).toHaveBeenCalledTimes(1);
    read.resolve(dataUrlOf("A"));
    await settle(t);
    expect(t.logic.state.forwardedShareItems).toHaveLength(1);
    expect(t.resetShareIntent).toHaveBeenCalledTimes(1);
    const nonce = t.logic.state.forwardedShareNonce;
    await t.receive({
      shareIntent: {
        ...emptyShareIntent,
        files: [image("a.png")],
        type: "media",
      },
    });
    expect(reads).toHaveBeenCalledTimes(1);
    expect(t.logic.state.forwardedShareNonce).toBe(nonce);
    expect(t.resetShareIntent).toHaveBeenCalledTimes(1);
  });

  it("starts a new read for a different file share", async () => {
    const t = await setup({ inputs: { searchParams: KEY } });
    withReads(t);
    await t.receive(fileShare([image("a.png")]));
    const nonce = t.logic.state.forwardedShareNonce;
    await t.receive({
      shareIntent: {
        ...emptyShareIntent,
        files: [image("b.png")],
        type: "media",
      },
    });
    expect(t.logic.state.forwardedShareItems).toEqual([forwarded("b.png")]);
    expect(t.logic.state.forwardedShareNonce).not.toBe(nonce);
    expect(t.resetShareIntent).toHaveBeenCalledTimes(2);
  });

  it("drops the read result when the intent is cleared before the read ends", async () => {
    const t = await setup({ inputs: { searchParams: KEY } });
    const read = deferred<string>();
    vi.spyOn(t.app.services.nativeSharedFile, "readAsDataUrl").mockReturnValue(
      Effect.promise(() => read.promise),
    );
    await t.receive(fileShare([image("a.png")]));
    await t.receive({ hasShareIntent: false, shareIntent: emptyShareIntent });
    read.resolve(dataUrlOf("A"));
    await settle(t);
    expect(t.logic.state.forwardedShareItems).toEqual([]);
    expect(t.resetShareIntent).not.toHaveBeenCalled();
  });

  it("reports a file reader defect and releases the share for another attempt", async () => {
    const t = await setup({ inputs: { searchParams: KEY } });
    const error = new Error("Reader unavailable");
    withReads(t).mockReturnValueOnce(Effect.die(error));
    await t.receive(fileShare([image("a.png")]));
    expect(t.capturedErrors()).toEqual([error]);
    expect(t.resetShareIntent).not.toHaveBeenCalled();
    await t.receive(fileShare([image("a.png")]));
    expect(t.logic.state.forwardedShareItems).toEqual([forwarded("a.png")]);
  });

  it("drops the read result after cleanup", async () => {
    const t = await setup({ inputs: { searchParams: KEY } });
    const read = deferred<string>();
    vi.spyOn(t.app.services.nativeSharedFile, "readAsDataUrl").mockReturnValue(
      Effect.promise(() => read.promise),
    );
    await t.receive(fileShare([image("a.png")]));
    expect(t.logic.state.currentWebViewUrl).toBe(DASHBOARD);
    await t.logic.cleanup();
    read.resolve(dataUrlOf("A"));
    await settle(t);
    expect(t.logic.state.forwardedShareItems).toEqual([]);
    expect(t.logic.state.forwardedShareNonce).toBeUndefined();
    expect(t.resetShareIntent).not.toHaveBeenCalled();
    expect(t.scriptsFor("main")).toEqual([]);
  });

  it("treats an image URL without the share key as a page to save", async () => {
    const url = "https://example.com/pic.png";
    const t = await setup({ inputs: urlShare(url), initialize: false });
    const imageSave = vi.spyOn(
      t.app.services.welcomeCloud,
      "saveSharedImageUrl",
    );
    await t.logic.initialize();
    await settle(t);
    expect(t.logic.state).toMatchObject({
      sharedSavePage: { url, queued: true },
      childWebViewState: { url, openedUrl: url },
      forwardedShareItems: [],
    });
    expect(imageSave).not.toHaveBeenCalled();
  });
});

describe("WelcomeScreenLogic repeated shares", () => {
  const url = "https://example.com/a";

  it("clears the share state when a file share opens the dashboard", async () => {
    const t = await setup({ inputs: { searchParams: KEY } });
    vi.spyOn(t.app.storage.asyncStorage, "setItem").mockRejectedValueOnce(
      new Error("disk full"),
    );
    await t.receive(urlShare(url));
    expect(t.logic.state).toMatchObject({
      saveUrlRequestFailureState: { url },
      childWebViewState: { url },
      currentWebViewUrl: null,
    });
    withReads(t);
    await t.receive(fileShare([image("a.png")]));
    expect(t.logic.state).toMatchObject({
      currentWebViewUrl: DASHBOARD,
      pendingSharedSaveUrl: null,
      nativeShareSavePageLoadingState: null,
      saveUrlRequestFailureState: null,
      childWebViewState: null,
      mainWebViewError: null,
      // The share page of the earlier URL stays.
      sharedSavePage: { url },
    });
    // A loaded dashboard is not reloaded.
    loadMain(t);
    await t.receive(fileShare([image("b.png")]));
    expect(t.logic.state.forwardedShareItems).toEqual([forwarded("b.png")]);
    expect(t.logic.state.isWebViewLoaded).toBe(true);
  });

  it("reuses the share page when the same URL is shared again", async () => {
    const t = await setup({ inputs: { searchParams: KEY } });
    await t.receive(urlShare(url));
    const first = t.logic.state.sharedSavePage;
    // The app resets the share intent before the next share arrives.
    await t.receive({ hasShareIntent: false, shareIntent: emptyShareIntent });
    await t.receive(urlShare(url));
    expect(t.resetShareIntent).toHaveBeenCalledTimes(2);
    expect(t.logic.state.sharedSavePage).toEqual(first);
    expect(t.logic.state.linkSaveQueue.items).toHaveLength(1);
    expect(t.logic.state.childWebViewState).toMatchObject({ url });
  });

  it("keeps a loaded dashboard when an Instagram post opens", async () => {
    const t = await setup({ inputs: { searchParams: {} } });
    loadMain(t);
    await t.receive(urlShare("https://www.instagram.com/p/XYZ/"));
    expect(t.logic.state).toMatchObject({
      currentWebViewUrl: DASHBOARD,
      isWebViewLoaded: true,
      childWebViewState: null,
      sharedSavePage: { url: "https://www.instagram.com/p/XYZ/" },
    });
  });
});
