import { expect, it, vi } from "vitest";
import {
  buildTestEntitlements,
  setupContentScriptLogicTest,
} from "@/features/global-ui-state/ui/test-fixtures/content-script-harness";
import {
  setupSharedReadApp,
  runOnTestServer,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import {
  setupInstagramInteractions,
  setupTwitterInteractions,
} from "./content-script-social-interactions";

const INSTAGRAM_POST = "https://www.instagram.com/p/DaOJhJIklSi";
const X_POST = "https://x.com/BecomingCritter/status/2042103586167955910";

const SAVE = "save-content-entity";

runOnTestServer();

/** The page with the real background, save function and database. */
async function openPage(url: string) {
  const app = await setupSharedReadApp({
    entitlements: buildTestEntitlements(),
  });
  const page = window as unknown as {
    happyDOM: { setURL(url: string): void };
  };
  page.happyDOM.setURL(url);
  const { logic, services, events } = await setupContentScriptLogicTest({
    url,
    modules: app.modules,
    user: app.firstUser,
  });
  app.cloud.setMockResponse("manage-x-sync", async () => ({
    status: { connected: false, enabled: false },
  }));
  const closed = new AbortController();
  const cleanups: (() => void | Promise<void>)[] = [];
  let afterUserRead = async () => {};
  const auth = new Proxy(app.bgModules.auth, {
    get: (target, name, receiver) =>
      name === "getCachedCurrentUser"
        ? async () => {
            const user = await target.getCachedCurrentUser();
            await afterUserRead();
            return user;
          }
        : Reflect.get(target, name, receiver),
  });
  const setup = {
    bgModules: new Proxy(app.bgModules, {
      get: (target, name, receiver) =>
        name === "auth" ? auth : Reflect.get(target, name, receiver),
    }),
    globalLogic: logic,
    services,
    logger: services.logger,
    isDisposed: () => closed.signal.aborted,
    addCleanup: (cleanup: () => void | Promise<void>) => {
      cleanups.push(cleanup);
    },
  };
  await setupTwitterInteractions(setup);
  await setupInstagramInteractions(setup);
  return {
    app,
    logic,
    /** The posts in the library of an account, read with a direct query. */
    savedPosts: async (userId: string) => {
      const { rows } = await app.sql.query<{ id: string; url: string }>(
        `select content.id, content.metadata->>'url' as url
           from public.user_content_entities entry
           join public.content_entities content on content.id = entry.content_id
          where entry.user_id = $1`,
        [userId],
      );
      return rows;
    },
    sentSaves: () => app.paths.filter((path) => path === SAVE),
    likeInstagramPost: () =>
      services.instagram.events.emitDetached({
        type: "interaction",
        interaction: { url: INSTAGRAM_POST, saveType: "like" },
      }),
    likeXPost: () =>
      services.twitter.events.emitDetached({
        type: "interaction",
        interaction: { url: X_POST, saveType: "like" },
      }),
    getReports: () =>
      app.capturedErrors.flatMap((event) =>
        event.type === "captureError"
          ? [`${event.options?.context}: ${(event.error as Error).message}`]
          : [],
      ),
    getShownErrors: () =>
      events.flatMap((event) =>
        event.type === "showError" ? [event.message] : [],
      ),
    /** Another account signs in just before the X save goes out. */
    signInSecondAfterUserRead: () => {
      afterUserRead = () => app.switchTo(app.second);
    },
    /** A closed page UI gets no news of the sign-in. */
    signInSecondAccount: async () => {
      await app.switchTo(app.second);
      if (!closed.signal.aborted) logic.acceptAuthenticatedUser(app.secondUser);
    },
    /** The page UI closes; the background stays. */
    close: async () => {
      closed.abort();
      for (const cleanup of cleanups.toReversed()) await cleanup();
      await logic.cleanup();
    },
  };
}

/** Waits longer than the default second, because a cold test database is slow. */
const eventually = (check: () => void | Promise<void>) =>
  vi.waitFor(check, { timeout: 10_000 });

it.each([
  { when: "while the page UI is open", closes: false },
  { when: "after the page UI closed", closes: true },
])(
  "does not save a liked Instagram post for an account that signs in $when",
  async ({ closes }) => {
    const page = await openPage(INSTAGRAM_POST);
    const { app } = page;
    const settings = app.holdNext("memex_get_current_user_settings");
    page.likeInstagramPost();
    await settings.reached;
    if (closes) await page.close();
    await page.signInSecondAccount();

    settings.release();

    await eventually(() =>
      expect(page.getReports()).toEqual([
        "save-instagram-via-interaction: Your account changed. Check which account is signed in, then try again.",
      ]),
    );
    expect(await page.savedPosts(app.first.user.id)).toEqual([]);
    expect(await page.savedPosts(app.second.user.id)).toEqual([]);
    expect(page.getShownErrors()).toEqual([]);
  },
  30_000,
);

it("saves a liked Instagram post when the page UI closes during the settings read", async () => {
  const page = await openPage(INSTAGRAM_POST);
  const { app } = page;
  const settings = app.holdNext("memex_get_current_user_settings");
  page.likeInstagramPost();
  await settings.reached;
  await page.close();

  settings.release();

  await eventually(async () =>
    expect(await page.savedPosts(app.first.user.id)).toMatchObject([
      { url: INSTAGRAM_POST },
    ]),
  );
  expect(page.sentSaves()).toHaveLength(1);
  expect(page.getReports()).toEqual([]);
}, 30_000);

it("tells the user about an Instagram save that cannot read the settings", async () => {
  const page = await openPage(INSTAGRAM_POST);
  const settings = page.app.holdNext("memex_get_current_user_settings");
  page.likeInstagramPost();
  await settings.reached;

  settings.fail(new Error("no settings"));

  await eventually(() =>
    expect(page.getShownErrors()).toEqual([
      "Error saving Instagram post (like)",
    ]),
  );
  expect(page.getReports()).toHaveLength(1);
  expect(await page.savedPosts(page.app.first.user.id)).toEqual([]);
}, 30_000);

it("keeps a post out of the cache of an account that signs in during its save", async () => {
  const page = await openPage(INSTAGRAM_POST);
  const { app, logic } = page;
  const save = app.holdNext(SAVE);
  page.likeInstagramPost();
  await save.reached;
  expect(logic.state.saveNotification?.status).toBe("saving");
  await page.signInSecondAccount();

  save.release();

  await eventually(() => expect(logic.state.saveNotification).toBeUndefined());
  expect(await page.savedPosts(app.first.user.id)).toMatchObject([
    { url: INSTAGRAM_POST },
  ]);
  // The next account has only the open page, as content that it did not save.
  const saved = Object.values(logic.state.contentEntities).filter(
    (entity) => !("unsaved" in entity) || !entity.unsaved,
  );
  expect(saved).toEqual([]);
  expect(await page.savedPosts(app.second.user.id)).toEqual([]);
  expect(page.getReports()).toEqual([
    expect.stringMatching(
      /^save-instagram-via-interaction: Your account chang/,
    ),
  ]);
  expect(page.getShownErrors()).toEqual([]);
}, 30_000);

it.each([
  { site: "Instagram", url: INSTAGRAM_POST, like: "likeInstagramPost" },
  { site: "X", url: X_POST, like: "likeXPost" },
] as const)(
  "hides a failed $site save from an account that signs in during the save",
  async ({ url, like }) => {
    const page = await openPage(url);
    const save = page.app.holdNext(SAVE);
    page[like]();
    await save.reached;
    await page.signInSecondAccount();

    page.app.failRequests(SAVE);
    save.fail(new TypeError("Failed to fetch"));

    await eventually(() =>
      expect(page.getReports()).toEqual([
        expect.stringMatching(
          /^save-(instagram|tweet)-via-interaction: Could not reach Memex\./,
        ),
      ]),
    );
    expect(page.getShownErrors()).toEqual([]);
    await eventually(() =>
      expect(page.logic.state.saveNotification).toBeUndefined(),
    );
  },
  30_000,
);

it("does not save a liked X post for an account that signs in after the last check", async () => {
  const page = await openPage(X_POST);
  page.signInSecondAfterUserRead();
  page.likeXPost();

  await eventually(async () =>
    expect(page.getReports().length + page.sentSaves().length).toBeGreaterThan(
      0,
    ),
  );
  expect(page.sentSaves()).toEqual([]);
  expect(page.getReports()).toEqual([
    "save-tweet-via-interaction: Your account changed. Check which account is signed in, then try again.",
  ]);
  expect(page.getShownErrors()).toEqual([]);
}, 30_000);
