import { describe, expect, it } from "vitest";
import { watchCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import {
  answerOutside,
  setupSharedReadApp,
  runOnTestServer,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import type { PageInteractionsEvent } from "./types";

runOnTestServer();

const SAVE = "save-content-entity";
const PAGE_URL = "https://en.wikipedia.org/wiki/Memex";

/** The first account saves a page with the real background and database. */
async function setup() {
  const app = await setupSharedReadApp();
  await answerOutside({
    address: PAGE_URL,
    body: "<html><head><title>Memex</title></head><body><main><p>A memory extender.</p></main></body></html>",
  });
  // The tests share one database. Each one saves its page for the first time.
  await app.sql.query(
    "delete from public.content_entities where type in ('web', 'twitter', 'tiktok')",
  );
  const server = watchCloudCalls(app);
  const { pageInteractions } = app.modules;
  const events: PageInteractionsEvent[] = [];
  pageInteractions.events.listen((event) => {
    events.push(event);
  });
  return {
    ...app,
    ...server,
    events,
    save: (url: string) =>
      pageInteractions.createPageFromData({ data: { url } }),
    savedByFirst: () => server.savedTypes(app.first.user.id),
    savedBySecond: () => server.savedTypes(app.second.user.id),
  };
}

describe.each([
  ["a page", PAGE_URL, "web"],
  ["a post", "https://x.com/a/status/12345", "twitter"],
  ["a video", "https://www.tiktok.com/@a/video/7603570874620382478", "tiktok"],
])("PageInteractionsBackgroundLogic saves %s", (_name, url, type) => {
  it("in its account and reports it one time", async () => {
    const app = await setup();

    const entity = await app.save(url);

    expect(await app.savedByFirst()).toEqual([type]);
    expect(app.calls.filter((name) => name === SAVE)).toHaveLength(1);
    expect(app.events).toEqual([
      {
        type: "entityCreated",
        entity: expect.objectContaining({ id: entity.id, type }),
      },
    ]);
  });

  it("not in an account that signs in before the request", async () => {
    const app = await setup();
    const { auth } = app.services;
    const { getCurrentUser } = auth;
    auth.getCurrentUser = async () => {
      auth.getCurrentUser = getCurrentUser;
      const user = await getCurrentUser();
      await app.switchTo(app.second);
      return user;
    };

    const saving = app.save(url);
    await Promise.allSettled([saving]);

    expect(await app.savedBySecond()).toEqual([]);
    expect(await app.savedByFirst()).toEqual([]);
    expect(app.events).toEqual([]);
    await expect(saving).rejects.toThrow("Your account changed.");
  });

  it("without an event for an account that signs in during the request", async () => {
    const app = await setup();
    const answer = app.holdAnswer(SAVE);
    const saving = app.save(url);
    await answer.reached;
    await app.switchTo(app.second);
    answer.release();

    await Promise.allSettled([saving]);
    expect(app.events).toEqual([]);
    expect(await app.savedByFirst()).toEqual([type]);
    expect(await app.savedBySecond()).toEqual([]);
    await expect(saving).rejects.toThrow("Your account changed.");
  });
});
