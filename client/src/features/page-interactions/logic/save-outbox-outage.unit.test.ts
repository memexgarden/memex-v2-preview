import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  json,
  setUpCloudFunctionsService,
  type Reply,
} from "@/features/cloud-functions/services/test-fixtures/cloud-functions-service-setup";
import type { SaveContentFunctionInput } from "@app/common/features/page-interactions/handlers/types";
import {
  CONTENT_ID,
  makePageInteractionsRpc as make,
} from "./test-page-interactions-rpc";

const MINUTE = 60_000;
const STOPPED = Number.MAX_SAFE_INTEGER;
const page = {
  data: { url: "https://example.com/a" },
  responseMode: "receipt" as const,
};
const saved = { ok: true, processingRequestId: CONTENT_ID };
const unreachable: Reply = () => {
  throw new TypeError("Failed to fetch");
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

/** The real service, whose server gives `reply` until the test changes it. */
function setUp(reply: Reply) {
  let current = reply;
  const { service, requests } = setUpCloudFunctionsService({
    signedIn: true,
    replies: Array.from({ length: 100 }, () => (request) => current(request)),
  });
  return {
    ...make(service),
    requests,
    answerWith: (next: Reply) => {
      current = next;
    },
  };
}

describe("save outbox during an outage", () => {
  it.each<[string, Reply]>([
    ["the network is down", unreachable],
    ["the server is overloaded", () => json({ error: "Too many" }, 429)],
    ["the gateway has no server", () => json({ error: "Down" }, 521)],
  ])("repeats a save with growing pauses while %s", async (_name, reply) => {
    const { logic, outbox, answerWith } = setUp(reply);
    await expect(logic.saveContentEntity(page)).rejects.toThrow();

    const pauses: number[] = [];
    for (let replay = 0; replay < 8; replay++) {
      await logic.replayQueuedSaveRequests();
      const [row] = await outbox.rows();
      expect(row).toMatchObject({ payload: page, attemptCount: 0 });
      pauses.push((row.nextRetryAt - Date.now()) / MINUTE);
      vi.setSystemTime(row.nextRetryAt);
    }
    expect(pauses).toEqual([0, 5, 15, 35, 60, 60, 60, 60]);

    answerWith(() => json(saved));
    await logic.replayQueuedSaveRequests();
    expect(await outbox.rows()).toEqual([]);
    await logic.cleanup();
  });

  it.each([400, 500])(
    "stops a save that the server refuses two times with %s",
    async (status) => {
      const { logic, outbox, requests } = setUp(() =>
        json({ error: "Refused" }, status),
      );
      await expect(logic.saveContentEntity(page)).rejects.toThrow();
      await logic.replayQueuedSaveRequests();
      await logic.replayQueuedSaveRequests();
      expect(await outbox.rows()).toMatchObject([
        { attemptCount: 2, nextRetryAt: STOPPED },
      ]);

      const sent = requests.length;
      await logic.replayQueuedSaveRequests();
      expect(requests).toHaveLength(sent);
      await logic.cleanup();
    },
  );

  const note = {
    data: { type: "annotation", id: CONTENT_ID },
  } as SaveContentFunctionInput;
  it.each<[string, string, SaveContentFunctionInput, boolean]>([
    [
      "resumes a save that did not reach the server",
      "[CloudFunctionsService] save-content-entity could not reach Memex. Check the connection.",
      page,
      true,
    ],
    [
      "resumes a save that met a gateway error",
      "[CloudFunctionsService] save-content-entity failed (503): Down",
      page,
      true,
    ],
    [
      "leaves a refused save",
      "[CloudFunctionsService] save-content-entity failed (500): Broken",
      page,
      false,
    ],
    ["leaves a save without a clear reason", "Failed to fetch", page, false],
    ["leaves a save that arrived", "Already saved", page, false],
    [
      "leaves an old note, which could replace a newer text",
      "[CloudFunctionsService] save-content-entity could not reach Memex.",
      note,
      false,
    ],
  ])(
    "%s that the earlier version stopped",
    async (_name, errorMessage, payload, isResumed) => {
      const { logic, outbox, requests, user } = setUp(() => json(saved));
      const row = await Effect.runPromise(
        outbox.storage.enqueueSaveRequest({
          functionName: "save-content-entity",
          publicOrigin: "o",
          payload,
          userId: user.uid,
          now: Date.now(),
          attemptCount: 2,
          nextRetryAt: STOPPED,
        }),
      );
      await Effect.runPromise(
        outbox.storage.markSaveRequestFailed({
          id: row.id,
          errorMessage,
          now: Date.now(),
          nextRetryAt: STOPPED,
        }),
      );

      await logic.replayQueuedSaveRequests();

      expect(requests).toHaveLength(isResumed ? 1 : 0);
      expect(await outbox.rows()).toHaveLength(isResumed ? 0 : 1);
      await logic.cleanup();
    },
  );
});
