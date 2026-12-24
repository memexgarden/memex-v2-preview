import { ReadOnlyDemoAccountError } from "@app/common/features/demo-mode/types";
import { expect, it, onTestFinished, vi } from "vitest";
import { createOutbox } from "@/features/page-interactions/logic/test-save-outbox";
import { setupSharedContentScriptApp } from "./test-fixtures/shared-read-app";

const SAVE = "save-content-entity";
const PAGE_URL = "https://example.com/articles/save";
const PDF_URL = "https://example.com/files/paper.pdf";

type SaveInput = { data: { url?: string } };

/**
 * The first account opens a page with the real background and database. The
 * save function is a double that records each request and its account. The
 * token of a request decides the account, or else the active session.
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
  const { cloud, services, first, second, storage, contentExtraction } = app;
  contentExtraction.setPageContent({
    cleanedHtml: "<html><body><p>Page body</p></body></html>",
    innerText: "Page body",
  });

  const requests: { userId?: string; url?: string }[] = [];
  let answer = async (): Promise<void> => {};
  const answerOther = cloud.callFunction.bind(cloud) as (
    ...args: unknown[]
  ) => Promise<unknown>;
  const callFunction = async (
    name: string,
    input: SaveInput,
    options?: { accessToken?: string },
  ) => {
    if (name !== SAVE) return answerOther(name, input, options);
    const token = options?.accessToken;
    const userId = token
      ? [first, second].find((one) => one.access_token === token)?.user.id
      : (await services.auth.getCurrentUser())?.uid;
    requests.push({ userId, url: input.data.url });
    await answer();
    const entity = { type: "web", ...input.data, id: crypto.randomUUID() };
    return "responseMode" in input && input.responseMode === "receipt"
      ? { ok: true, processingRequestId: crypto.randomUUID() }
      : { entity, entities: [entity], isNew: true };
  };
  vi.spyOn(cloud, "callFunction").mockImplementation(callFunction as never);

  // Node has no IndexedDB, so the real outbox runs in a browser page.
  const outbox = createOutbox();
  storage.saveOutbox = outbox.storage;

  return {
    ...app,
    requests,
    readQueue: outbox.rows,
    /** Runs when a request leaves the page, before the background gets it. */
    onRequest: (run: () => Promise<void>) => {
      beforeBackground.run = run;
    },
    onAnswer: (run: () => Promise<void>) => {
      answer = run;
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

type TestApp = Awaited<ReturnType<typeof setup>>;

const saves = [
  ["and waits", ({ logic }: TestApp) => logic.saveCurrentPageAndWait()],
  ["for a receipt", ({ logic }: TestApp) => logic.saveCurrentPage()],
] as const;

it.each(saves)("saves the page one time %s", async (_name, save) => {
  const app = await setup(PAGE_URL);

  await save(app);

  expect(app.requests).toEqual([{ userId: app.first.user.id, url: PAGE_URL }]);
  expect(app.capturedErrors).toEqual([]);
});

it.each(saves)(
  "does not save the page %s in an account that signs in while it is read",
  async (_name, save) => {
    const app = await setup(PAGE_URL);
    const read = app.holdPageRead();
    const saving = save(app);
    await read.reached;
    await app.switchTo(app.second);
    read.release();

    await Promise.allSettled([saving]);

    expect(app.requests).toEqual([]);
    expect(await app.readQueue()).toEqual([]);
    expect(app.capturedErrors).toMatchObject([
      { error: { message: "Your account changed." } },
    ]);
  },
);

it("does not save a PDF in an account that signs in before the request", async () => {
  const app = await setup(PDF_URL);
  app.onRequest(() => app.switchTo(app.second));

  await Promise.allSettled([app.logic.saveCurrentPageAndWait()]);

  expect(app.requests).toEqual([]);
  expect(app.capturedErrors).toMatchObject([
    { error: { message: "Your account changed." } },
  ]);
});

it("keeps a save that fails after an account change for its own account", async () => {
  const app = await setup(PAGE_URL);
  app.onAnswer(async () => {
    await app.switchTo(app.second);
    throw new Error("Server is down");
  });

  await app.logic.saveCurrentPage();

  const { id: userId } = app.first.user;
  expect(app.requests).toEqual([{ userId, url: PAGE_URL }]);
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
  app.onAnswer(async () => {
    throw new ReadOnlyDemoAccountError();
  });

  await app.logic.saveCurrentPage();

  expect(await app.readQueue()).toMatchObject([
    { userId: app.first.user.id, payload: { data: { url: PAGE_URL } } },
  ]);
});
