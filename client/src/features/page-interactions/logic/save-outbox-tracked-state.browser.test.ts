import { readFileSync } from "node:fs";
import { build } from "esbuild";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, expect, it, onTestFinished } from "vitest";
import {
  answerOutside,
  runOnTestServer,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { getAuthSessionStorageKey } from "@/features/auth/utils/web-session-hint";
import { MEMEX_RUNTIME_CONFIG_GLOBAL } from "@app/common/features/self-hosting/types";

runOnTestServer();

const TEST_TIMEOUT_MS = 60_000;
const SAVE = "**/functions/save-content-entity";
const ROOT = new URL("../../../../../", import.meta.url).pathname;
const [article] = (
  JSON.parse(
    readFileSync(
      `${ROOT}testing/e2e/captures/web-pages-two-domains.json`,
      "utf8",
    ),
  ) as { pages: { url: string; title: string; html: string }[] }
).pages;
const [FIRST_TEXT, SECOND_TEXT] = article.html
  .match(/<p>(.*?)<\/p>/s)![1]
  .split(". ");

// The app of the web page, where the background runs next to the components.
const PAGE = `
  import { createElement as h } from "react";
  import { createRoot } from "react-dom/client";
  import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
  import { AuthService } from "@/features/auth/services/auth-service";
  import { CloudFunctionsService } from "@/features/cloud-functions/services/cloud-functions-service";
  import { setupCoreBackgroundModules } from "@/features/core/live/background-worker/core-modules";
  import { setupBackgroundTestServices } from "@/features/core/live/services/background/test-background-services";
  import { setupContentScriptTestServices } from "@/features/core/live/services/content-script/test-content-script-services";
  import { getApiUrl, getDatabaseClient, getFunctionsUrl, getPublishableKey } from "@/features/core/live/setup/database-client";
  import { setupStorage } from "@/features/core/live/storage";
  import { createDatabaseService } from "@/features/core/live/storage/database-service";
  import { createGlobalUIPluginFactories } from "@/features/app-runtime/ui/create-global-ui-plugin-factories";
  import { setupMockChrome } from "@/features/app-runtime/utils/mock-chrome";
  import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
  import { OptionsScriptGlobalUILogic } from "@/features/global-ui-state/ui/options-script-global-ui-logic";
  import { createRpcClient, createRpcServer } from "@/features/web-extension-rpc/utils/web-extension-rpc";
  import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";

  const { session, user } = globalThis.account;
  const runtimeConfig = createAppRuntimeConfig();
  const webExtAPIs = setupMockChrome({ tabId: 1, baseUrl: runtimeConfig.publicOrigin });
  globalThis.chrome = webExtAPIs;
  const rpcTransport = new DirectRpcTransport();
  const db = getDatabaseClient();
  const deps = {
    contentScriptRpcClient: createRpcClient(rpcTransport),
    optionsScriptRpcClient: createRpcClient(rpcTransport),
    webExtAPIs, db, getPublishableKey, getApiUrl, getFunctionsUrl,
  };
  const services = setupBackgroundTestServices(deps);
  const reports = [];
  services.errorHandling.captureError = (_error, options) =>
    reports.push(options?.context);
  services.auth = new (class extends AuthService {
    getCurrentUser = async () => ({ uid: user.id, email: user.email });
    getCurrentUserWithAccessToken = async () => ({
      uid: user.id, accessToken: session.access_token,
    });
    getCurrentSession = async () => ({ accessToken: session.access_token });
  })(deps);
  services.cloudFunctions = new CloudFunctionsService({
    ...deps,
    getServices: () => services,
    getAuthClient: () => ({
      getSession: async () => session,
      refreshSession: async () => session,
    }),
  });
  const modules = setupCoreBackgroundModules({
    ...deps, services,
    storage: setupStorage({ database: createDatabaseService(db) }),
  });
  createRpcServer(rpcTransport, modules);
  void modules.pageInteractions.refreshForCurrentUser();
  const bgModules = createRpcClient(rpcTransport);
  const globalLogic = new OptionsScriptGlobalUILogic({
    services: setupContentScriptTestServices({
      webExtAPIs, window, document, runtimeConfig, bgModules,
    }),
    bgModules, rpcTransport,
    createPluginFactories: createGlobalUIPluginFactories,
    initialInputs: { closeTab: () => {} },
  });
  globalLogic.acceptAuthenticatedUser(user);

  function Results() {
    const { contentEntities } = useLogicState(globalLogic);
    return Object.values(contentEntities)
      .filter(({ type }) => type === "web")
      .map((entity) => h("article", { key: entity.id },
        entity.title,
        h("button", {
          onClick: () =>
            globalLogic.saveUnsavedContentEntity(entity).catch(() => {
              document.title = "Save failed";
            }),
        }, "Save")));
  }
  createRoot(document.querySelector("#root")).render(h(Results));
  Object.assign(globalThis, {
    showResult: (entity) => globalLogic.addContentEntitiesToCache([entity]),
    saveNote: ({ text, pageId, noteId, isUpdate }) =>
      globalLogic.saveNoteToPage(
        { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] },
        pageId, noteId, isUpdate,
      ),
    reports,
  });
`;

declare const showResult: (entity: unknown) => void;
declare const saveNote: (note: {
  text: string;
  pageId: string;
  noteId: string;
  isUpdate: boolean;
}) => Promise<void>;
declare const reports: (string | undefined)[];

let browser: Browser;
let script: string;

beforeAll(async () => {
  const bundle = await build({
    stdin: { contents: PAGE, resolveDir: import.meta.dirname },
    tsconfig: `${ROOT}client/tsconfig.json`,
    define: {
      "import.meta.env": "{}",
      "process.env.NODE_ENV": '"production"',
      "process.env": "{}",
    },
    loader: { ".svg": "text", ".png": "empty", ".css": "empty" },
    jsx: "automatic",
    bundle: true,
    write: false,
    logLevel: "error",
  });
  script = bundle.outputFiles[0].text;
  browser = await chromium.launch({
    channel: process.env.GITHUB_ACTIONS === "true" ? "chrome" : undefined,
  });
}, 120_000);
afterAll(() => browser?.close());

async function readStoredSaves() {
  const databases = await indexedDB.databases();
  if (!databases.some(({ name }) => name === "save-outbox")) return [];
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open("save-outbox");
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  return new Promise<{ payload: { data: Record<string, unknown> } }[]>(
    (resolve, reject) => {
      const read = db
        .transaction("queued-save-requests")
        .objectStore("queued-save-requests")
        .getAll();
      read.onsuccess = () => resolve(read.result);
      read.onerror = () => reject(read.error);
      db.close();
    },
  );
}

/** One search result that is not in the library, in a real browser. */
async function openResult() {
  const { first, firstUser, sql } = await setupSharedReadApp();
  const { origin } = window.location;
  const context = await browser.newContext();
  onTestFinished(() => context.close());
  const page = await context.newPage();
  const pageErrors: string[] = [];
  page.on("pageerror", ({ message }) => pageErrors.push(message));
  await page.route(`${origin}/`, (route) =>
    route.fulfill({
      contentType: "text/html",
      body: '<!doctype html><div id="root"></div>',
    }),
  );
  const pageGlobals = JSON.stringify({
    account: { session: first, user: firstUser },
    [MEMEX_RUNTIME_CONFIG_GLOBAL]: {
      publicOrigin: origin,
      publishableKey: "sb_publishable_memex_pglite_e2e",
    },
  });
  await page.addInitScript(
    ({ sessionKey, session, globals }) => {
      localStorage.setItem(sessionKey, session);
      Object.assign(globalThis, JSON.parse(globals));
    },
    {
      sessionKey: getAuthSessionStorageKey(`${origin}/api/v1`),
      session: JSON.stringify(first),
      globals: pageGlobals,
    },
  );
  const open = async () => {
    await page.goto(`${origin}/`);
    await page.addScriptTag({ content: script });
  };
  await open();
  await answerOutside({ address: article.url, body: article.html });
  const pageId = crypto.randomUUID();
  await page.evaluate((entity) => showResult(entity), {
    id: pageId,
    type: "web",
    url: article.url,
    title: article.title,
    tag_ids: [],
    unsaved: true,
  });
  const stopRequests = () => page.route(SAVE, (route) => route.abort());
  return {
    page,
    pageId,
    pageErrors,
    stopRequests,
    allowRequests: () => page.unroute(SAVE),
    reload: open,
    save: () => page.getByRole("button", { name: "Save" }).click(),
    storedSaves: () => page.evaluate(readStoredSaves),
    reports: () => page.evaluate(() => reports),
    library: async () =>
      (
        await sql.query<{ url: string }>(
          `select c.metadata->>'url' as url from public.user_content_entities u
             join public.content_entities c on c.id = u.content_id
            where u.user_id = $1 and c.type = 'web'`,
          [firstUser.id],
        )
      ).rows.map(({ url }) => url),
    noteText: async (id: string) =>
      JSON.stringify(
        (
          await sql.query(
            "select metadata from public.content_entities where id = $1",
            [id],
          )
        ).rows,
      ),
  };
}

const ENQUEUE_FAILURE = "page-interactions:save-outbox-enqueue";

it(
  "stores a copy of a result before the request ends",
  async () => {
    const { page, pageId, pageErrors, reports, save, storedSaves } =
      await openResult();
    const held = Promise.withResolvers<void>();
    onTestFinished(() => held.resolve());
    await page.route(SAVE, async (route) => {
      await held.promise;
      await route.continue();
    });
    const sent = page.waitForRequest(SAVE);

    await save();
    await sent;

    expect(await storedSaves()).toMatchObject([
      { payload: { data: { id: pageId, url: article.url, tag_ids: [] } } },
    ]);
    held.resolve();
    await expect.poll(storedSaves).toEqual([]);
    expect(await reports()).not.toContain(ENQUEUE_FAILURE);
    expect(pageErrors).toEqual([]);
  },
  TEST_TIMEOUT_MS,
);

it(
  "repeats the failed save of a result after a reload",
  async () => {
    const app = await openResult();
    await app.stopRequests();
    await app.save();
    await expect
      .poll(app.storedSaves)
      .toMatchObject([{ lastErrorMessage: expect.any(String) }]);
    expect(await app.library()).toEqual([]);

    await app.allowRequests();
    await app.reload();

    await expect.poll(app.library, { timeout: 20_000 }).toEqual([article.url]);
    await expect.poll(app.storedSaves).toEqual([]);
  },
  TEST_TIMEOUT_MS,
);

it(
  "saves the edit of a queued note together with its unsaved page",
  async () => {
    const app = await openResult();
    const noteId = crypto.randomUUID();
    const sendNote = (text: string, isUpdate: boolean) =>
      app.page.evaluate((note) => saveNote(note), {
        text,
        isUpdate,
        noteId,
        pageId: app.pageId,
      });
    await app.stopRequests();
    await sendNote(FIRST_TEXT, false);
    await expect.poll(app.storedSaves).toMatchObject([
      {
        payload: { data: { id: noteId } },
        lastErrorMessage: expect.any(String),
      },
    ]);
    // After its failed save, the page cache has the entity of the component.
    await app.save();
    await expect.poll(() => app.page.title()).toBe("Save failed");

    await app.allowRequests();
    await sendNote(SECOND_TEXT, true);

    await expect
      .poll(() => app.noteText(noteId), { timeout: 20_000 })
      .toContain(SECOND_TEXT);
    await expect
      .poll(app.storedSaves, { timeout: 20_000 })
      .toMatchObject([{ payload: { data: { id: app.pageId } } }]);
  },
  TEST_TIMEOUT_MS,
);

it(
  "reports a copy that the browser refuses, and still sends the save",
  async () => {
    const app = await openResult();
    await app.page.evaluate(() => {
      IDBObjectStore.prototype.put = () => {
        throw new DOMException("The disk is full.", "QuotaExceededError");
      };
    });

    await app.save();

    await expect.poll(app.library, { timeout: 20_000 }).toEqual([article.url]);
    expect((await app.reports()).filter((c) => c === ENQUEUE_FAILURE)).toEqual([
      ENQUEUE_FAILURE,
    ]);
  },
  TEST_TIMEOUT_MS,
);
