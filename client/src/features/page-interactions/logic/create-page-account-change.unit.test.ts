import { describe, expect, it } from "vitest";
import { makePageInteractionsRpc } from "./test-page-interactions-rpc";
import type { PageInteractionsEvent } from "./types";

const PAGE_URL = "https://en.wikipedia.org/wiki/Memex";
const TWEET_URL = "https://x.com/a/status/12345";

/** Account "u" saves a page. `signInOther` gives the session to "b". */
function setup() {
  const rpc = makePageInteractionsRpc();
  const events: PageInteractionsEvent[] = [];
  rpc.logic.events.listen((event) => {
    events.push(event);
  });
  const answer = Promise.withResolvers<unknown>();
  rpc.callFunction.mockImplementation(() => answer.promise);
  return {
    ...rpc,
    events,
    signInOther: () => {
      rpc.getCurrentUser.mockResolvedValue({ uid: "b" });
      rpc.getCurrentSession.mockImplementation(async (account) =>
        account?.userId === "b" ? { accessToken: "session of b" } : null,
      );
    },
    finishSave: (url: string, type: string) => {
      const entity = { id: "saved-1", type, url, tag_ids: [] };
      answer.resolve({ entity, entities: [entity], isNew: true });
    },
  };
}

describe.each([
  ["a page", PAGE_URL, "web"],
  ["a post", TWEET_URL, "twitter"],
  ["a video", "https://www.tiktok.com/@a/video/7234567890123456789", "tiktok"],
])("PageInteractionsBackgroundLogic saves %s", (_name, url, type) => {
  it("with the session of its account and reports it one time", async () => {
    const app = setup();
    const saving = app.logic.createPageFromData({ data: { url } });
    app.finishSave(url, type);

    await expect(saving).resolves.toMatchObject({ id: "saved-1", type });
    expect(app.callFunction.mock.calls).toEqual([
      [
        "save-content-entity",
        { data: expect.objectContaining({ type }) },
        { accessToken: "t" },
      ],
    ]);
    expect(app.events).toEqual([
      {
        type: "entityCreated",
        entity: expect.objectContaining({ id: "saved-1" }),
      },
    ]);
  });

  it("not in an account that signs in before the request", async () => {
    const app = setup();
    app.getCurrentUser.mockImplementationOnce(async () => {
      app.signInOther();
      return { uid: "u" };
    });
    const saving = app.logic.createPageFromData({ data: { url } });
    app.finishSave(url, type);

    await expect(saving).rejects.toThrow("Your account changed.");
    expect(app.callFunction).not.toHaveBeenCalled();
    expect(app.events).toEqual([]);
    expect(await app.outbox.rows()).toEqual([]);
  });

  it("without an event for an account that signs in during the request", async () => {
    const app = setup();
    const saving = app.logic.createPageFromData({ data: { url } });
    await expect.poll(() => app.callFunction.mock.calls.length).toBe(1);
    app.signInOther();
    app.finishSave(url, type);

    await expect(saving).rejects.toThrow("Your account changed.");
    expect(app.events).toEqual([]);
  });
});

it("does not queue a failed page save, as before", async () => {
  const app = setup();
  app.callFunction.mockRejectedValue(new Error("offline"));

  await expect(
    app.logic.createPageFromData({ data: { url: PAGE_URL } }),
  ).rejects.toThrow("offline");

  expect(await app.outbox.rows()).toEqual([]);
  expect(app.events).toEqual([]);
});
