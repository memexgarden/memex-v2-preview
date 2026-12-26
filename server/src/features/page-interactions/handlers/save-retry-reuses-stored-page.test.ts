/** The app retries a failed save by the ID of its request. */
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createTestBackend, type TestUser } from "../../core/tests/api";
import {
  NO_CALLS,
  TIMEOUT_MS,
  setupStoredPageSaves,
} from "./test-stored-page-saves";

describe("the retry of a save that failed while the site did not answer", () => {
  /** The person has the page, and an older save of it or its note failed. */
  const failThenSavePage = async (
    fail: (
      test: Awaited<ReturnType<typeof setupStoredPageSaves>>,
      user: TestUser,
    ) => unknown,
  ) => {
    const test = await setupStoredPageSaves(await createTestBackend());
    const user = await test.newUser();
    test.web.site = "offline";
    await expect(fail(test, user)).rejects.toThrow("fetch failed");
    expect(await test.library(user)).toEqual([]);
    test.web.site = "online";
    // With the same address, this save would complete the failed request.
    const { entity } = await test.savePage(user, {
      url: `${test.url}#Painting`,
    });
    test.web.site = "offline";
    return { test, user, pageId: entity.id, before: await test.library(user) };
  };

  it(
    "uses the stored copy for a page",
    async () => {
      const { test, user, pageId, before } = await failThenSavePage(
        (test, user) => test.savePage(user),
      );
      expect(before).toHaveLength(1);
      const failed = await test.failedRequests(user);
      expect(failed).toHaveLength(1);

      const retry = await test.callsOf(() =>
        test.retryRequest(user, failed[0].id),
      );

      expect(retry.calls).toEqual(NO_CALLS);
      expect(retry.result.entity.id).toBe(pageId);
      expect(await test.library(user)).toEqual(before);
      expect(await test.requestOf(failed[0].id)).toEqual({
        fetch_status: "completed",
        content_entity_id: pageId,
        is_forced: true,
      });
    },
    TIMEOUT_MS,
  );

  it(
    "uses the stored copy for the page of a note",
    async () => {
      const { test, user, pageId, before } = await failThenSavePage(
        (test, user) => test.saveNote(user, randomUUID()),
      );
      expect(before).toHaveLength(1);
      const failed = await test.failedRequests(user);
      expect(failed.map(({ type }) => type)).toEqual(["annotation", "web"]);
      const [noteRequest, pageRequest] = failed;

      const retry = await test.callsOf(() =>
        test.retryRequest(user, noteRequest.id),
      );

      expect(retry.calls).toEqual(NO_CALLS);
      expect(await test.pagesOfNote(retry.result.entity.id)).toEqual([pageId]);
      expect(await test.library(user)).toEqual(before);
      expect(await test.requestOf(pageRequest.id)).toEqual({
        fetch_status: "completed",
        content_entity_id: pageId,
        is_forced: true,
      });
    },
    TIMEOUT_MS,
  );
});
