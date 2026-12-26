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
import { createOutbox } from "./test-save-outbox";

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

  it("reports an outage one time until its error changes", async () => {
    const { logic, outbox, answerWith, captureError } = setUp(unreachable);
    await expect(logic.saveContentEntity(page)).rejects.toThrow();
    const replay = async () => {
      await logic.replayQueuedSaveRequests();
      const [row] = await outbox.rows();
      vi.setSystemTime(row.nextRetryAt);
    };

    await replay();
    await replay();
    await replay();
    expect(captureError).toHaveBeenCalledOnce();

    answerWith(() => json({ error: "Too many" }, 429));
    await replay();
    await replay();
    expect(captureError).toHaveBeenCalledTimes(2);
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

describe("a save that waits in the outbox before it is sent", () => {
  // The browser frees the locks of a background that ends.
  const endedLocks: LockManager = {
    query: async () => ({}),
    request: async (
      _name: string,
      options: LockOptions | LockGrantedCallback<unknown>,
      work?: LockGrantedCallback<unknown>,
    ) => (work ?? (options as LockGrantedCallback<unknown>))(null),
  };

  it("is sent by the next background when the first one ends", async () => {
    const outbox = createOutbox();
    const ended = make(undefined, endedLocks, outbox);
    ended.callFunction.mockReturnValue(new Promise(() => undefined));
    void ended.logic.saveContentEntity(page);
    await vi.waitFor(() => expect(ended.callFunction).toHaveBeenCalledOnce());

    const next = make(undefined, navigator.locks, outbox);
    next.callFunction.mockResolvedValue(saved);
    await next.logic.replayQueuedSaveRequests();
    expect(next.callFunction).not.toHaveBeenCalled();
    vi.setSystemTime(Date.now() + 5 * MINUTE);
    await next.logic.replayQueuedSaveRequests();

    expect(next.callFunction).toHaveBeenCalledExactlyOnceWith(
      "save-content-entity",
      page,
      expect.anything(),
    );
    expect(await outbox.rows()).toEqual([]);
    await next.logic.cleanup();
  });

  it("is not sent by a second background while the first request runs", async () => {
    const outbox = createOutbox();
    const first = make(undefined, navigator.locks, outbox);
    const second = make(undefined, navigator.locks, outbox);
    const reply = Promise.withResolvers<unknown>();
    first.callFunction.mockReturnValue(reply.promise);
    const save = first.logic.saveContentEntity(page);
    await vi.waitFor(() => expect(first.callFunction).toHaveBeenCalledOnce());

    vi.setSystemTime(Date.now() + 5 * MINUTE);
    await second.logic.replayQueuedSaveRequests();
    expect(await outbox.rows()).toHaveLength(1);
    reply.resolve(saved);
    await expect(save).resolves.toEqual(saved);
    vi.setSystemTime(Date.now() + 5 * MINUTE);
    await second.logic.replayQueuedSaveRequests();

    expect(second.callFunction).not.toHaveBeenCalled();
    expect(await outbox.rows()).toEqual([]);
    await first.logic.cleanup();
    await second.logic.cleanup();
  });

  it("is sent one time by two backgrounds that replay it together", async () => {
    const outbox = createOutbox();
    const first = make(undefined, navigator.locks, outbox);
    const second = make(undefined, navigator.locks, outbox);
    await expect(first.logic.saveContentEntity(page)).rejects.toThrow(
      "offline",
    );
    const reply = Promise.withResolvers<unknown>();
    first.callFunction.mockReturnValue(reply.promise);
    const replay = first.logic.replayQueuedSaveRequests();
    await vi.waitFor(() => expect(first.callFunction).toHaveBeenCalledTimes(2));

    // The claim of the first background ends while its request still runs.
    vi.setSystemTime(Date.now() + 5 * MINUTE);
    await second.logic.replayQueuedSaveRequests();
    reply.resolve(saved);
    await replay;

    expect(second.callFunction).not.toHaveBeenCalled();
    expect(await outbox.rows()).toEqual([]);
    await first.logic.cleanup();
    await second.logic.cleanup();
  });

  it("queues only the refused items after a partly accepted batch", async () => {
    const { logic, callFunction, outbox } = make();
    const items = ["a", "b"].map((path) => ({
      data: { url: `https://example.com/${path}` },
    }));
    callFunction.mockResolvedValueOnce({
      results: [
        { ok: true, queued: true },
        { ok: false, error: "refused" },
      ],
    });
    await logic.saveContentEntityBatch({ items });
    expect(await outbox.rows()).toMatchObject([
      { payload: items[1], source: "batch-save" },
    ]);
    await logic.cleanup();
  });

  it("is queued after the browser closed the database", async () => {
    const { logic, outbox } = setUp(unreachable);
    await expect(logic.saveContentEntity(page)).rejects.toThrow();
    await outbox.clearDatabase();
    expect(await outbox.rows()).toEqual([]);

    await expect(logic.saveContentEntity(page)).rejects.toThrow();
    expect(await outbox.rows()).toMatchObject([{ payload: page }]);
    await logic.cleanup();
  });

  it("is still sent when the browser refuses the outbox", async () => {
    const { logic, callFunction, outbox } = make();
    await outbox.upgradeDatabase();
    callFunction.mockResolvedValueOnce(saved);
    await expect(logic.saveContentEntity(page)).resolves.toEqual(saved);
    await expect(
      Effect.runPromise(outbox.storage.getSaveRequest(CONTENT_ID)),
    ).rejects.toThrow("less than the existing version");
    await logic.cleanup();
  });
});
