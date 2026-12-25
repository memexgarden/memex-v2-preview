import { expect, it, vi } from "vitest";
import {
  importUrls as urls,
  setupBulkImportApp,
  storedImport,
} from "./test-fixtures/bulk-import-app";

const running = urls.map((url) => `${url} running`);

it.each([{ reply: "before B signs in" }, { reply: "while B is signed in" }])(
  "hides an import of A from B and ends it after A returns, with the reply $reply",
  async ({ reply }) => {
    const app = await setupBulkImportApp();
    const { globalLogic, firstUser: userA, secondUser: userB } = app;
    for (const user of [userA, userB])
      for (const url of urls) await app.addFailedUrl(user.id, url);
    await app.signIn(userA);
    const importing = globalLogic.importDashboardUrls({ urls });
    await vi.waitFor(() => expect(app.saves).toHaveLength(1));
    expect(app.rows()).toEqual(running);
    if (reply === "before B signs in") {
      app.save.resolve();
      await importing;
    }

    await app.signIn(userB);
    expect(app.rows()).toEqual([]);
    app.save.resolve();
    await importing;
    expect(app.rows()).toEqual([]);
    expect(app.itemStates()).toEqual([]);
    await vi.waitFor(async () => {
      const [job] = await app.storedJobs(userA.id);
      expect(job?.items.map((item) => item.status)).toEqual([
        "queued",
        "queued",
      ]);
    });
    expect(await app.storedJobs(userB.id)).toEqual([]);

    await app.signIn(userA);
    expect(app.rows()).toEqual(running);
    expect(app.itemStates()).toEqual(["queued", "queued"]);

    await app.finishImports(userA.id);
    await globalLogic.hydrateSaveContentBulkImportProgressFromCache();
    await vi.waitFor(async () =>
      expect(await app.failedUrls(userA.id)).toEqual([]),
    );
    await vi.waitFor(async () =>
      expect(await app.storedJobs(userA.id)).toEqual([]),
    );
    expect(app.rows()).toEqual([]);
    expect(
      Object.values(globalLogic.state.contentEntities)
        .map((entity) => ("url" in entity ? entity.url : undefined))
        .sort(),
    ).toEqual(urls);
    expect(await app.failedUrls(userB.id)).toEqual(urls);
  },
  30_000,
);

it.each([
  { name: "one link", links: urls.slice(0, 1) },
  { name: "several links", links: urls },
])(
  "does not import $name for an account that signed in in another tab",
  async ({ links }) => {
    const app = await setupBulkImportApp();
    await app.signIn(app.firstUser);
    // The page has not heard of this sign-in.
    await app.switchTo(app.second);
    app.save.resolve();

    await expect(
      app.globalLogic.importDashboardUrls({ urls: links }),
    ).rejects.toMatchObject({ errorCode: "ACCOUNT_CHANGED" });

    expect(app.saves).toEqual([]);
    expect(app.rows()).toEqual([]);
  },
  30_000,
);

it("drops the hidden rows of an import that another tab has finished", async () => {
  const app = await setupBulkImportApp();
  const { firstUser: userA, secondUser: userB } = app;
  await app.signIn(userA);
  app.save.resolve();
  await app.globalLogic.importDashboardUrls({ urls });
  await app.signIn(userB);
  await vi.waitFor(async () =>
    expect(await app.storedJobs(userA.id)).toHaveLength(1),
  );
  await app.finishInOtherTab(userA.id);

  await app.signIn(userA);

  expect(app.rows()).toEqual([]);
  expect(app.itemStates()).toEqual([]);
}, 30_000);

it("does not store an import again that another tab has finished", async () => {
  const app = await setupBulkImportApp();
  const { id } = app.firstUser;
  await app.storeProgress(id, storedImport(id, crypto.randomUUID()));
  const importing = app.globalLogic.importDashboardUrls({ urls });
  await vi.waitFor(() => expect(app.saves).toHaveLength(1));
  expect((await app.storedJobs(id)).map((job) => job.id)).toEqual(["earlier"]);

  await app.finishInOtherTab(id);
  app.save.resolve();
  await importing;

  await vi.waitFor(async () =>
    expect(await app.storedJobs(id)).toHaveLength(1),
  );
  expect((await app.storedJobs(id))[0]?.id).not.toBe("earlier");
}, 30_000);

/** One link of A is saved with a tag. The read of the tag waits. */
async function saveLinkAndHoldTagRead() {
  const app = await setupBulkImportApp();
  const { firstUser: userA, secondUser: userB, globalLogic } = app;
  const url = "https://example.com/tagged";
  for (const user of [userA, userB]) await app.addFailedUrl(user.id, url);
  await app.signIn(userA);
  const tagRead = app.holdNext("user_tags");
  app.savedEntityFields.tag_ids = [crypto.randomUUID()];
  app.save.resolve();
  const importing = globalLogic.importDashboardUrls({ urls: [url] });
  await tagRead.reached;
  return {
    ...app,
    url,
    userA,
    userB,
    finish: async () => {
      tagRead.release();
      await importing;
    },
  };
}

it("removes the failed entry of a saved link after the page closes", async () => {
  const app = await saveLinkAndHoldTagRead();
  await app.globalLogic.cleanup();
  await app.finish();
  expect(await app.failedUrls(app.userA.id)).toEqual([]);
  expect(await app.failedUrls(app.userB.id)).toEqual([app.url]);
}, 30_000);

it("keeps the failed entry of the next account when a link of the earlier account is saved", async () => {
  const app = await saveLinkAndHoldTagRead();
  await app.signIn(app.userB);
  await app.finish();
  expect(await app.failedUrls(app.userB.id)).toEqual([app.url]);
}, 30_000);
