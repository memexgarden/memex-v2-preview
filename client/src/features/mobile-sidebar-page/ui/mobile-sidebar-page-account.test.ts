import { expect, it, vi } from "vitest";
import { YOUTUBE_STORAGE_KEYS } from "@/features/in-page-ui/types";
import { getContentIdForUrl } from "@app/common/features/core/utils/content/content-entity-utils";
import { buildTestEntitlements } from "@/features/global-ui-state/ui/test-fixtures/content-script-harness";
import {
  ONE_PIXEL_PNG,
  watchCloudCalls,
} from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import {
  answerOutside,
  runOnTestServer,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import {
  createDeferred,
  openSidebarView,
  PAGE_URL,
  settle,
} from "./test-fixtures/mobile-sidebar-page-harness";

runOnTestServer();

/** The sidebar view with the real background, server and database. */
async function openSidebar() {
  const shared = await setupSharedReadApp({
    entitlements: buildTestEntitlements(),
  });
  const { calls, saved, storedFiles } = watchCloudCalls(shared);
  await answerOutside({
    address: PAGE_URL,
    body: "<html><head><title>A story</title></head><body><main><p>The text of the story.</p></main></body></html>",
  });
  const sidebar = await openSidebarView(shared);
  const { globalLogic } = shared;
  const getCurrentPage = () => {
    const { contentEntities, currentContentEntity } = globalLogic.state;
    return currentContentEntity
      ? contentEntities[currentContentEntity]
      : undefined;
  };
  return {
    ...sidebar,
    calls,
    saved,
    storedFiles,
    /** The session changes before the app shows the next account. */
    changeSession: () => shared.switchTo(shared.second),
    savedUrls: async (userId: string) =>
      (await saved(userId)).map(({ metadata }) => metadata.url),
    getCurrentPage,
    waitForPageOf: (userId: string) =>
      vi.waitFor(() => expect(getCurrentPage()?.user_id).toBe(userId), {
        timeout: 10_000,
      }),
    signInSecondAccount: async () => {
      await shared.switchTo(shared.second);
      globalLogic.acceptAuthenticatedUser(shared.secondUser);
    },
  };
}

it("shows the page of the next account after another sign-in", async () => {
  const sidebar = await openSidebar();
  sidebar.app.openPage({ url: PAGE_URL, documentKey: "document-1" });
  await sidebar.waitForPageOf(sidebar.firstUser.id);

  await sidebar.signInSecondAccount();

  await sidebar.waitForPageOf(sidebar.secondUser.id);
  expect(sidebar.globalLogic.state.pageReadyForStorageOps).toBe(true);
}, 30_000);

it("shows the page of the next account when the sign-in comes during the page load", async () => {
  const sidebar = await openSidebar();
  const lookup = sidebar.holdNext("content_entities");
  sidebar.app.openPage({ url: PAGE_URL, documentKey: "document-1" });
  await lookup.reached;

  await sidebar.signInSecondAccount();
  lookup.release();

  await sidebar.waitForPageOf(sidebar.secondUser.id);
}, 30_000);

it("does not save a page for the next account, and does not show that failure to it", async () => {
  const sidebar = await openSidebar();
  const { app, events, reports } = sidebar;
  const request = createDeferred<unknown>();
  app.pageHelper.getCurrentPageSaveRequest = () => request.promise;
  app.openPage({ url: PAGE_URL, documentKey: "document-1" });
  app.startPageHelper();
  await sidebar.waitForPageOf(sidebar.firstUser.id);
  await sidebar.mountSidebar();
  app.runCommand("savePage");
  await vi.waitFor(() =>
    expect(app.pageHelperCalls.map(({ method }) => method)).toContain(
      "getCurrentPageSaveRequest",
    ),
  );

  await sidebar.signInSecondAccount();
  request.resolve({ data: { author: "Ann" } });

  await vi.waitFor(() =>
    expect(reports()).toEqual([
      "mobile-sidebar:save-page: The page changed before it could be saved",
    ]),
  );
  expect(sidebar.calls).not.toContain("save-content-entity");
  expect(events.map(({ type }) => type)).not.toContain("showError");
}, 30_000);

it.each([
  [
    "saveTikTokFromFeed",
    "https://www.tiktok.com/@scout2015/video/6718335390845095173",
  ],
  ["saveYoutubeShortFromFeed", "https://www.youtube.com/shorts/dQw4w9WgXcQ"],
  [
    "saveFacebookReelFromFeed",
    "https://www.facebook.com/reel/1234567890123456",
  ],
])(
  "refuses %s of the shown account when the next one is signed in",
  async (method, url) => {
    const sidebar = await openSidebar();
    const { app, calls } = sidebar;
    app.openPage({ url, documentKey: "document-1" });
    await sidebar.changeSession();

    await expect(
      app.callFromPage("pageInteractions", method, { url, saveType: "like" }),
    ).rejects.toThrow("Your account changed");

    expect(calls).not.toContain("save-content-entity");
  },
  30_000,
);

it("saves the page after another sign-in for the next account", async () => {
  const sidebar = await openSidebar();
  const { app } = sidebar;
  app.pageHelper.getCurrentPageSaveRequest = () => ({ data: {} });
  app.openPage({ url: PAGE_URL, documentKey: "document-1" });
  app.startPageHelper();
  await sidebar.waitForPageOf(sidebar.firstUser.id);
  await sidebar.mountSidebar();
  await sidebar.signInSecondAccount();
  await sidebar.waitForPageOf(sidebar.secondUser.id);

  app.runCommand("savePage");
  await expect
    .poll(() => sidebar.savedUrls(sidebar.secondUser.id), { timeout: 10_000 })
    .toEqual([PAGE_URL]);
  expect(await sidebar.savedUrls(sidebar.firstUser.id)).toEqual([]);
  await settle();
}, 30_000);

it("stops the library read of a cancelled page call", async () => {
  const sidebar = await openSidebar();
  const { app } = sidebar;
  app.openPage({ url: PAGE_URL, documentKey: "document-1" });
  await sidebar.waitForPageOf(sidebar.firstUser.id);
  const lookup = sidebar.holdNext("content_entities");
  const params = {
    externalId: getContentIdForUrl(PAGE_URL),
    normalizedUrl: PAGE_URL,
  };
  void app.callFromPage(
    "pageInteractions",
    "getContentInfoByExternalId",
    params,
  );
  const request = await lookup.reached;
  expect(request.signal.aborted).toBe(false);

  app.cancelLastCallFromPage();

  expect(request.signal.aborted).toBe(true);
  lookup.release();
  await expect(
    app.callFromPage("pageInteractions", "getContentInfoByExternalId", params),
  ).resolves.toEqual({ page: null, unsaved: true });
}, 30_000);

it("stores a player setting that the page sent before it left", async () => {
  const sidebar = await openSidebar();
  const { app, webExtAPIs } = sidebar;
  const { playbackSpeed } = YOUTUBE_STORAGE_KEYS;
  // The write waits for the page's own load, and the page leaves meanwhile.
  const load = sidebar.holdNext("content_entities");
  app.openPage({
    url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    documentKey: "document-1",
  });
  await load.reached;
  void app.callFromPage("settings", "setLocalSetting", playbackSpeed, 1.5);
  app.cancelLastCallFromPage();
  load.release();

  await expect
    .poll(() => webExtAPIs.storage.local.get(playbackSpeed), {
      timeout: 10_000,
    })
    .toEqual({ [playbackSpeed]: 1.5 });
}, 30_000);

/** The website view calls after the session changed and before the app shows it. */
const PAGE_SAVES: [string, string, string, (id: string) => unknown][] = [
  [
    "note",
    "pageInteractions",
    "saveAnnotationWithRelationships",
    (id) => ({
      annotationId: id,
      annotationMetadata: { content: { type: "doc", content: [] } },
    }),
  ],
  [
    "page",
    "pageInteractions",
    "saveContentEntity",
    () => ({ data: { type: "web", url: PAGE_URL, title: "A story" } }),
  ],
  [
    "page data",
    "pageInteractions",
    "createPageFromData",
    () => ({ data: { type: "web", url: PAGE_URL, title: "A story" } }),
  ],
  [
    "image",
    "imageSupport",
    "uploadImage",
    (id) => ({ id, ...ONE_PIXEL_PNG, isReference: true }),
  ],
];

it.each(PAGE_SAVES)(
  "does not save the %s of the shown account for the next one",
  async (_, module, method, buildParams) => {
    const sidebar = await openSidebar();
    const { app, secondUser } = sidebar;
    app.openPage({ url: PAGE_URL, documentKey: "document-1" });
    await sidebar.waitForPageOf(sidebar.firstUser.id);
    const id = await app.callFromPage("pageInteractions", "generateContentId");
    await sidebar.changeSession();

    await expect(
      app.callFromPage(module, method, buildParams(id as string)),
    ).rejects.toThrow("Your account changed");

    expect(await sidebar.saved(secondUser.id)).toEqual([]);
    expect(await sidebar.storedFiles(secondUser.id)).toEqual([]);
  },
  30_000,
);

/** A highlight and its note, which both accounts have on the same page. */
async function openHighlightedPage() {
  const sidebar = await openSidebar();
  const { sql, firstUser, secondUser } = sidebar;
  const { rows } = await sql.query<{ id: string }>(
    "insert into public.content_entities (type, metadata, external_id) values ('web', $1, $2) returning id",
    [
      JSON.stringify({ url: PAGE_URL, title: "A story" }),
      getContentIdForUrl(PAGE_URL),
    ],
  );
  const page = rows[0].id;
  const selector = {
    id: crypto.randomUUID(),
    type: "selector",
    selector_type: "text_selector",
    quote: "The text",
    target_id: page,
  };
  const note = crypto.randomUUID();
  await sql.query(
    "insert into public.content_entities (id, user_id, type, metadata) values ($1, $3, 'selector', $4), ($2, $3, 'annotation', $5)",
    [
      selector.id,
      note,
      firstUser.id,
      JSON.stringify(selector),
      JSON.stringify({ content: { type: "doc", content: [] } }),
    ],
  );
  await sql.query(
    "insert into public.content_entities_relationships (source_id, target_id) values ($1, $3), ($1, $2), ($2, $3)",
    [note, selector.id, page],
  );
  await sql.query(
    "insert into public.user_content_entities (user_id, content_id) select u, c from unnest($1::uuid[]) u, unnest($2::uuid[]) c",
    [
      [firstUser.id, secondUser.id],
      [page, selector.id, note],
    ],
  );
  sidebar.app.openPage({ url: PAGE_URL, documentKey: "document-1" });
  await vi.waitFor(
    () =>
      expect(sidebar.globalLogic.state.contentEntities).toHaveProperty(
        selector.id,
      ),
    { timeout: 10_000 },
  );
  const libraries = async () => {
    const stored = await sql.query(
      "select user_id, content_id, highlight_color from public.user_content_entities where content_id = any($1::uuid[]) order by user_id, content_id",
      [[selector.id, note]],
    );
    return stored.rows;
  };
  return { ...sidebar, selector, note, libraries };
}

type HighlightedPage = Awaited<ReturnType<typeof openHighlightedPage>>;

const HIGHLIGHT_CHANGES: [
  string,
  string,
  (page: HighlightedPage) => unknown,
][] = [
  [
    "the color of a highlight",
    "updateSelector",
    ({ selector }) => ({ selector: { ...selector, color: 2 } }),
  ],
  [
    "the delete of a highlight",
    "deleteSelector",
    ({ selector }) => ({ selectorContentId: selector.id }),
  ],
  [
    "the delete of a note",
    "deleteAnnotation",
    ({ note }) => ({ annotationContentId: note }),
  ],
];

it.each(HIGHLIGHT_CHANGES)(
  "keeps %s out of the library of the next account",
  async (_, method, buildParams) => {
    const page = await openHighlightedPage();
    const before = await page.libraries();
    await page.changeSession();

    const change = page.app.callFromPage(
      "pageInteractions",
      method,
      buildParams(page),
    );
    await Promise.allSettled([change]);

    expect(await page.libraries()).toEqual(before);
    await expect(change).rejects.toThrow("Your account changed");
  },
  30_000,
);
