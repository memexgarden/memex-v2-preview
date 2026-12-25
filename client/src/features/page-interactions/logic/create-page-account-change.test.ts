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
const postId = () => String(crypto.getRandomValues(new Uint32Array(1))[0]);

/** The first account saves a page with the real background and database. */
async function setup(url: string) {
  const app = await setupSharedReadApp();
  await answerOutside({
    address: url,
    body: "<html><head><title>Memex</title></head><body><main><p>A memory extender.</p></main></body></html>",
  });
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
    save: () => pageInteractions.createPageFromData({ data: { url } }),
    savedByFirst: () => server.savedTypes(app.first.user.id),
    savedBySecond: () => server.savedTypes(app.second.user.id),
  };
}

describe.each([
  ["a page", () => `https://example.com/${crypto.randomUUID()}`, "web"],
  ["a post", () => `https://x.com/a/status/${postId()}`, "twitter"],
  ["a video", () => `https://www.tiktok.com/@a/video/${postId()}`, "tiktok"],
])("PageInteractionsBackgroundLogic saves %s", (_name, newUrl, type) => {
  it("in its account and reports it one time", async () => {
    const app = await setup(newUrl());

    const entity = await app.save();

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
    const app = await setup(newUrl());
    const { auth } = app.services;
    const { getCurrentUser } = auth;
    auth.getCurrentUser = async () => {
      auth.getCurrentUser = getCurrentUser;
      const user = await getCurrentUser();
      await app.switchTo(app.second);
      return user;
    };

    const saving = app.save();
    await Promise.allSettled([saving]);

    expect(await app.savedBySecond()).toEqual([]);
    expect(await app.savedByFirst()).toEqual([]);
    expect(app.events).toEqual([]);
    await expect(saving).rejects.toThrow("Your account changed.");
  });

  it("without an event for an account that signs in during the request", async () => {
    const app = await setup(newUrl());
    const answer = app.holdAnswer(SAVE);
    const saving = app.save();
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
