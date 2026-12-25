import { ReadOnlyDemoAccountError } from "@app/common/features/demo-mode/types";
import { expect, it, onTestFinished } from "vitest";
import { createOutbox } from "@/features/page-interactions/logic/test-save-outbox";
import { watchCloudCalls } from "./test-fixtures/cloud-call-watch";
import {
  runOnTestServer,
  setupSharedContentScriptApp,
} from "./test-fixtures/shared-read-app";

runOnTestServer();

const SAVE = "save-content-entity";
const PAGE_URL = "https://example.com/articles/save";
const PDF_URL = "https://example.com/files/paper.pdf";

/**
 * The first account opens a page with the real background, server and database.
 */
async function setup(url: string) {
  const beforeBackground = { run: async () => {} };
  const app = await setupSharedContentScriptApp({
    url,
    remote: {
      pageInteractions: {
        saveContentEntity: async (...args: never[]) => {
          await beforeBackground.run();
          return pageInteractions.saveContentEntity(...(args as [never]));
        },
      },
    } as never,
  });
  const { pageInteractions } = app.modules;
  const { first, second, storage, contentExtraction } = app;
  contentExtraction.setPageContent({
    cleanedHtml: "<html><body><p>Page body</p></body></html>",
    innerText: "Page body",
  });

  const server = watchCloudCalls(app);

  // Node has no IndexedDB, so the real outbox runs in a browser page.
  const outbox = createOutbox();
  storage.saveOutbox = outbox.storage;

  return {
    ...app,
    server,
    saveRequests: () => server.calls.filter((name) => name === SAVE),
    storedUrls: async () =>
      (
        await Promise.all(
          [first, second].map(({ user }) => server.saved(user.id)),
        )
      ).map((rows) => rows.map(({ metadata }) => metadata.url)),
    readQueue: outbox.rows,
    /** Runs when a request leaves the page, before the background gets it. */
    onRequest: (run: () => Promise<void>) => {
      beforeBackground.run = run;
    },
    holdPageRead: () => {
      const reached = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      onTestFinished(() => release.resolve());
      const read = contentExtraction.getPageEntityData.bind(contentExtraction);
      contentExtraction.getPageEntityData = async () => {
        const data = await read();
        reached.resolve();
        await release.promise;
        return data;
      };
      return { reached: reached.promise, release: release.resolve };
    },
  };
}

it("saves the page one time", async () => {
  const app = await setup(PAGE_URL);

  await app.logic.saveCurrentPage();

  await expect
    .poll(app.storedUrls, { timeout: 10_000 })
    .toEqual([[PAGE_URL], []]);
  expect(app.saveRequests()).toHaveLength(1);
  expect(app.capturedErrors).toEqual([]);
});

it("does not save the page in an account that signs in while it is read", async () => {
  const app = await setup(PAGE_URL);
  const read = app.holdPageRead();
  const saving = app.logic.saveCurrentPage();
  await read.reached;
  await app.switchTo(app.second);
  read.release();

  await saving;

  expect(app.saveRequests()).toEqual([]);
  expect(await app.readQueue()).toEqual([]);
  expect(app.capturedErrors).toMatchObject([
    {
      error: {
        message:
          "Your account changed. Check which account is signed in, then try again.",
      },
    },
  ]);
});

it("does not save a PDF in an account that signs in before the request", async () => {
  const app = await setup(PDF_URL);
  app.onRequest(() => app.switchTo(app.second));

  await app.logic.saveCurrentPage();

  expect(app.saveRequests()).toEqual([]);
  expect(app.capturedErrors).toMatchObject([
    {
      error: {
        message:
          "Your account changed. Check which account is signed in, then try again.",
      },
    },
  ]);
});

it("keeps a save that fails after an account change for its own account", async () => {
  const app = await setup(PAGE_URL);
  const request = app.server.holdRequest(SAVE);

  const saving = app.logic.saveCurrentPage();
  await request.reached;
  await app.switchTo(app.second);
  request.fail(new Error("Server is down"));
  await saving;

  const { id: userId } = app.first.user;
  expect(app.saveRequests()).toHaveLength(1);
  const queue = await app.readQueue();
  expect(queue).toMatchObject([
    { userId, payload: { data: { url: PAGE_URL }, responseMode: "receipt" } },
  ]);
  expect(queue[0]?.payload).not.toHaveProperty("expectedUserId");
  expect(app.capturedErrors).toMatchObject([
    { error: { message: "Server is down" } },
  ]);
});

it("queues a save that the server refuses for a demo account", async () => {
  const app = await setup(PAGE_URL);
  const request = app.server.holdRequest(SAVE);

  const saving = app.logic.saveCurrentPage();
  await request.reached;
  request.fail(new ReadOnlyDemoAccountError());
  await saving;

  expect(await app.readQueue()).toMatchObject([
    { userId: app.first.user.id, payload: { data: { url: PAGE_URL } } },
  ]);
});
