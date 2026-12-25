import { expect, it, vi } from "vitest";
import { serveContentSaves } from "@/features/global-ui-state/ui/test-fixtures/content-save-server";
import {
  buildTestEntitlements,
  setupContentScriptLogicTest,
} from "@/features/global-ui-state/ui/test-fixtures/content-script-harness";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import {
  setupInstagramInteractions,
  setupTwitterInteractions,
} from "./content-script-social-interactions";

const INSTAGRAM_POST = "https://www.instagram.com/p/DaOJhJIklSi";
const X_POST = "https://x.com/BecomingCritter/status/2042103586167955910";

/** The page with the real background and database. Only the server functions are doubles. */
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
  const server = serveContentSaves(app);
  const closed = new AbortController();
  const cleanups: (() => void | Promise<void>)[] = [];
  const setup = {
    bgModules: app.bgModules,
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
    server,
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
    const { app, server } = page;
    const settings = app.holdNext("memex_get_current_user_settings");
    page.likeInstagramPost();
    await settings.reached;
    if (closes) await page.close();
    await page.signInSecondAccount();

    settings.release();

    await eventually(() =>
      expect(page.getReports()).toEqual([
        "save-instagram-via-interaction: Your account changed.",
      ]),
    );
    expect(await server.saved(app.second.user.id)).toEqual([]);
    expect(await server.saved(app.first.user.id)).toEqual([]);
    expect(page.getShownErrors()).toEqual([]);
  },
  30_000,
);

it("saves a liked Instagram post when the page UI closes during the settings read", async () => {
  const page = await openPage(INSTAGRAM_POST);
  const { app, server } = page;
  const settings = app.holdNext("memex_get_current_user_settings");
  page.likeInstagramPost();
  await settings.reached;
  await page.close();

  settings.release();

  await eventually(async () =>
    expect(await server.saved(app.first.user.id)).toMatchObject([
      { metadata: { url: INSTAGRAM_POST } },
    ]),
  );
  expect(server.calls.filter((name) => name === "save-content-entity")).toEqual(
    ["save-content-entity"],
  );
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
  expect(await page.server.saved(page.app.first.user.id)).toEqual([]);
}, 30_000);

it("keeps a post out of the cache of an account that signs in during its save", async () => {
  const page = await openPage(INSTAGRAM_POST);
  const { app, logic, server } = page;
  const answer = server.holdAnswer("save-content-entity");
  page.likeInstagramPost();
  await answer.reached;
  expect(logic.state.saveNotification?.status).toBe("saving");
  const [post] = await server.saved(app.first.user.id);
  await page.signInSecondAccount();

  answer.release();

  await eventually(() => expect(logic.state.saveNotification).toBeUndefined());
  expect(logic.state.contentEntities[post.id]).toBeUndefined();
  expect(page.getReports()).toEqual([]);
}, 30_000);

it.each([
  { site: "Instagram", url: INSTAGRAM_POST, like: "likeInstagramPost" },
  { site: "X", url: X_POST, like: "likeXPost" },
] as const)(
  "hides a failed $site save from an account that signs in during the save",
  async ({ url, like }) => {
    const page = await openPage(url);
    const request = page.server.holdRequest("save-content-entity");
    page[like]();
    await request.reached;
    await page.signInSecondAccount();

    request.fail(new Error("offline"));

    await eventually(() =>
      expect(page.getReports()).toEqual([
        expect.stringMatching(
          /^save-(instagram|tweet)-via-interaction: offline$/,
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
