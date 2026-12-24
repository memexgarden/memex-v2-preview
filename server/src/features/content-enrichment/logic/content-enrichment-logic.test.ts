import { afterEach, describe, expect, test, vi } from "vitest";
import {
  createContentEnrichment as setUp,
  stored,
} from "./test-content-enrichment";

const enrichWebContent = vi.hoisted(() => vi.fn());
vi.mock("../handlers/enrich-web-content.js", () => ({ enrichWebContent }));

const image = { type: "image", url: "https://example.com/a.png" };
const describedImage = { ...image, description: "A chart" };
const indexPayload = (type: string) => ({
  entity_id: "entity",
  type,
  user_id: "user",
  processing_request_id: undefined,
  wait_for_indexing_fanout: false,
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the choice of the enricher", () => {
  test("ignores a request without an entity or with an unsupported type", async () => {
    const { logic, calls } = setUp();

    await expect(logic.enrichContent({ entity_id: "  " })).resolves.toEqual({
      success: true,
      updated: false,
      message: "No-op: missing entity_id",
    });
    await expect(
      logic.enrichContent({ entity_id: "entity" }),
    ).resolves.toMatchObject({
      message: "No-op: enrichment unsupported for unknown type",
    });
    await expect(
      logic.enrichContent({ entity_id: "entity", type: "tag" }),
    ).resolves.toMatchObject({
      message: "No-op: enrichment unsupported for tag",
    });
    expect(calls).toEqual(["getContentEntityType"]);
  });

  test.each([
    ["annotation", "enrichAnnotationContent"],
    ["youtube", "enrichYoutubeContent"],
    ["youtubeShorts", "enrichYoutubeContent"],
    ["twitter", "enrichTwitterContent"],
    ["twitterProfile", "enrichTwitterProfileContent"],
    ["linkedin", "enrichLinkedInContent"],
    ["linkedinCompany", "enrichLinkedInProfileContent"],
    ["linkedinProfile", "enrichLinkedInProfileContent"],
    ["youtubeChannel", "enrichYoutubeChannelContent"],
    ["tiktok", "enrichTiktokContent"],
    ["rumble", "enrichRumbleContent"],
    ["rumbleChannel", "enrichRumbleChannelContent"],
    ["facebook", "enrichFacebookContent"],
    ["instagram", "enrichInstagramContent"],
    ["instagramProfile", "enrichInstagramContent"],
    ["image", "enrichImageContent"],
    ["reddit", "enrichRedditContent"],
    ["subreddit", "enrichSubredditContent"],
    ["book", "enrichBookContent"],
  ])("sends %s to %s", async (type, enricher) => {
    const { logic, calls, inputs } = setUp({
      contentEnrichment: { getContentEntityType: () => type },
    });

    await logic.enrichContent({
      entity_id: " entity ",
      reason: "refresh",
      waitForEnrichment: false,
      skipBilling: true,
      takeId: "take",
      deferIndexing: true,
    });

    expect(calls.slice(0, 2)).toEqual(["getContentEntityType", enricher]);
    expect(inputs[enricher]![0]![0]).toMatchObject({
      entity_id: "entity",
      reason: "refresh",
      waitForEnrichment: true,
      skipBilling: true,
      takeId: "take",
    });
  });

  test.each([
    "chatThread",
    "chatgpt",
    "claude",
    "pdf",
    "substackPublication",
    "transcribedMedia",
  ])("only marks and indexes %s", async (type) => {
    const { logic, calls } = setUp({
      contentEnrichment: { getContentEntity: () => stored({}, type) },
    });

    await expect(
      logic.enrichContent({ entity_id: "entity", type }),
    ).resolves.toEqual({
      success: true,
      updated: false,
      message: `No-op: ${type} indexing bootstrap only`,
    });
    expect(calls).toEqual([
      "setStatus",
      "getContentEntity",
      "auto-tag-content",
      "index-content",
    ]);
  });
});

describe("the end of an enrichment", () => {
  test("marks the entity, tags it, indexes it and returns the current status", async () => {
    const { logic, calls, inputs } = setUp({
      enrich: () => ({
        success: true,
        updated: true,
        entity: { ...stored(), media: [describedImage], status: "old" },
      }),
    });

    const result = await logic.enrichContent({
      entity_id: "entity",
      type: "reddit",
    });

    expect(calls).toEqual([
      "enrichRedditContent",
      "setStatus",
      "getContentEntity",
      "auto-tag-content",
      "index-content",
      "getContentEntityLifecycleStatus",
    ]);
    expect(inputs.setStatus).toEqual([
      [{ contentEntityId: "entity", status: "enrichment-done" }],
    ]);
    expect(inputs["auto-tag-content"]).toEqual([
      [
        {
          content_entity_id: "entity",
          content_type: "reddit",
          user_id: "user",
          processing_request_id: undefined,
        },
      ],
    ]);
    expect(inputs["index-content"]).toEqual([[indexPayload("reddit")]]);
    expect(result.entity).toMatchObject({ id: "entity", status: "indexed" });
  });

  test("loads the stored entity when the caller waits and the enricher returns none", async () => {
    const { logic } = setUp({
      contentEnrichment: {
        getContentEntity: () => stored({ title: "Stored", status: "x" }),
        getContentEntityLifecycleStatus: () => null,
      },
    });

    const waited = await logic.enrichContent({
      entity_id: "entity",
      type: "reddit",
      waitForEnrichment: true,
    });
    const notWaited = await logic.enrichContent({
      entity_id: "entity",
      type: "reddit",
    });

    expect(waited.entity).toEqual({
      id: "entity",
      type: "reddit",
      title: "Stored",
      status: undefined,
    });
    expect(notWaited.entity).toBeUndefined();
  });

  test("fails while required media descriptions are missing", async () => {
    const enrich = () => ({
      success: true,
      updated: true,
      entity: { ...stored(), media: [image] },
    });
    const { logic, calls } = setUp({ enrich });

    await expect(
      logic.enrichContent({ entity_id: "entity", type: "reddit" }),
    ).rejects.toThrow(
      "Required media enrichment incomplete for reddit content entity entity",
    );
    expect(calls).toEqual(["enrichRedditContent"]);

    const withMessage = setUp({
      enrich: () => ({ ...enrich(), message: "The provider is down" }),
    });
    await expect(
      withMessage.logic.enrichContent({ entity_id: "entity", type: "reddit" }),
    ).rejects.toThrow("The provider is down");
  });

  test("accepts a missing transcript when the caller skips transcription", async () => {
    const enrich = () => ({
      success: true,
      updated: true,
      entity: { ...stored(), media: [{ type: "video", url: "v" }] },
    });

    await expect(
      setUp({ enrich }).logic.enrichContent({
        entity_id: "entity",
        type: "reddit",
      }),
    ).rejects.toThrow("Required media enrichment incomplete");
    await expect(
      setUp({ enrich }).logic.enrichContent({
        entity_id: "entity",
        type: "reddit",
        skipMediaTranscription: true,
      }),
    ).resolves.toMatchObject({ success: true });
  });

  test("leaves the YouTube status alone and accepts a video that was enriched before", async () => {
    const enrich = (message: string) => () => ({
      success: true,
      updated: false,
      message,
      entity: {
        ...stored({}, "youtube"),
        media: [{ type: "video", url: "v" }],
      },
    });
    const done = setUp({ enrich: enrich("No-op: youtube already enriched") });

    await done.logic.enrichContent({ entity_id: "entity", type: "youtube" });

    expect(done.calls).not.toContain("setStatus");
    expect(done.calls).toContain("index-content");
    await expect(
      setUp({ enrich: enrich("No transcript") }).logic.enrichContent({
        entity_id: "entity",
        type: "youtube",
      }),
    ).rejects.toThrow("No transcript");
  });

  test("ignores a deleted entity, but not another status error", async () => {
    const failing = (message: string) =>
      setUp({
        setStatus: async () => {
          throw new Error(message);
        },
      }).logic.enrichContent({ entity_id: "entity", type: "reddit" });

    await expect(
      failing("Content entity not found: entity"),
    ).resolves.toMatchObject({ success: true });
    await expect(failing("connection lost")).rejects.toThrow("connection lost");
  });

  test("indexes a failed enrichment without a status or tags", async () => {
    const { logic, calls } = setUp({
      enrich: () => ({ success: false, updated: false }),
    });

    await logic.enrichContent({ entity_id: "entity", type: "reddit" });

    expect(calls).toEqual(["enrichRedditContent", "index-content"]);
  });

  test("does not tag or index when the caller defers the indexing", async () => {
    const { logic, calls } = setUp();

    await logic.enrichContent({
      entity_id: "entity",
      type: "reddit",
      deferIndexing: true,
    });

    expect(calls).toEqual(["enrichRedditContent", "setStatus"]);
  });

  test.each([
    ["a finished tagging stage", { request: { auto_tagging_status: "done" } }],
    [
      "missing media descriptions",
      {
        request: { auto_tagging_status: "pending" },
        contentEnrichment: {
          getContentEntity: () => stored({ media: [image] }),
        },
      },
    ],
  ])("does not tag an entity with %s", async (_reason, options) => {
    const { logic, calls } = setUp(options);

    await logic.enrichContent({
      entity_id: "entity",
      type: "reddit",
      processingRequestId: "request",
    });

    expect(calls).toContain("loadRequest");
    expect(calls).not.toContain("auto-tag-content");
    expect(calls).toContain("index-content");
  });

  test("tags for a request with a pending tagging stage", async () => {
    const { logic, inputs } = setUp({
      request: { auto_tagging_status: "pending" },
    });

    await logic.enrichContent({
      entity_id: "entity",
      type: "reddit",
      processingRequestId: "request",
    });

    expect(inputs["auto-tag-content"]![0]![0]).toMatchObject({
      processing_request_id: "request",
    });
    expect(inputs["index-content"]![0]![0]).toMatchObject({
      processing_request_id: "request",
    });
  });

  test("never tags a selector", async () => {
    const selector = setUp({
      contentEnrichment: {
        getContentEntity: () => stored({ selector_type: "text" }, "selector"),
      },
    });

    await expect(
      selector.logic.enrichContent({ entity_id: "entity", type: "selector" }),
    ).resolves.toMatchObject({
      message: "No-op: selector indexing bootstrap only",
      entity: { id: "entity", status: "indexed" },
    });
    expect(selector.calls).not.toContain("auto-tag-content");
    expect(selector.calls).toContain("index-content");
  });
});

describe("the indexing", () => {
  const failedIndexing = {
    invoke: (name: string) =>
      name === "index-content"
        ? { success: false, message: "index failed" }
        : undefined,
  };

  test("fails the call only when the caller waits for it", async () => {
    await expect(
      setUp(failedIndexing).logic.enrichContent({
        entity_id: "entity",
        type: "reddit",
        waitForIndexing: true,
      }),
    ).rejects.toThrow("index failed");
    await expect(
      setUp(failedIndexing).logic.enrichContent({
        entity_id: "entity",
        type: "reddit",
      }),
    ).resolves.toMatchObject({ success: true });
  });

  test("keeps the runtime alive for the indexing and the tagging", async () => {
    const waitUntil = vi.fn();
    vi.stubGlobal("EdgeRuntime", { waitUntil });

    await setUp().logic.enrichContent({ entity_id: "entity", type: "reddit" });

    expect(waitUntil).toHaveBeenCalledTimes(2);
  });
});

describe("the background part of an enrichment", () => {
  function deferred() {
    let resolve!: (value: object) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<object>((onResolve, onReject) => {
      resolve = onResolve;
      reject = onReject;
    });
    return { promise, resolve, reject };
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

  test("still has an owner when the record of the required part fails", async () => {
    const background = deferred();
    const { logic, tracked } = setUp({
      tracked: true,
      setStatus: async () => {
        throw new Error("connection lost");
      },
      enrich: () => ({
        requiredResult: { success: true, updated: true },
        backgroundResult: background.promise,
      }),
    });

    await expect(
      logic.enrichContent({
        entity_id: "entity",
        type: "reddit",
        processingRequestId: "request",
      }),
    ).rejects.toThrow("connection lost");

    expect(tracked.map((task) => task.contextLabel)).toEqual([
      "enrich-content:reddit:background",
    ]);
    background.resolve({ success: true, updated: true });
    await settle();
  });

  test("indexes after the background work, without a wait of the caller", async () => {
    const background = deferred();
    const { logic, calls, tracked } = setUp({
      tracked: true,
      enrich: () => ({
        requiredResult: { success: true, updated: true },
        backgroundResult: background.promise,
      }),
    });

    await logic.enrichContent({
      entity_id: "entity",
      type: "reddit",
      reason: "refresh",
      processingRequestId: "request",
    });
    expect(calls).not.toContain("index-content");
    expect(tracked.map((task) => task.contextLabel)).toEqual([
      "enrich-content:auto-tag-content",
      "enrich-content:reddit:background",
    ]);
    expect(tracked[1]!.payload).toEqual({
      entity_id: "entity",
      type: "reddit",
      reason: "refresh",
      processingRequestId: "request",
    });

    background.resolve({ success: true, updated: true });
    await settle();
    expect(calls).toContain("index-content");
  });

  test("keeps the runtime alive until the later indexing ends", async () => {
    const alive: Promise<unknown>[] = [];
    vi.stubGlobal("EdgeRuntime", {
      waitUntil: (promise: Promise<unknown>) => alive.push(promise),
    });
    const indexing = deferred();
    const { logic } = setUp({
      enrich: () => ({
        requiredResult: { success: true, updated: true },
        backgroundResult: Promise.resolve({ success: true, updated: true }),
      }),
      invoke: (name) =>
        name === "index-content" ? indexing.promise : undefined,
    });

    await logic.enrichContent({ entity_id: "entity", type: "reddit" });
    // The second promise is the background work. The first one is the tagging.
    let ended = false;
    void alive[1]!.then(() => {
      ended = true;
    });
    await settle();
    expect(ended).toBe(false);
    indexing.resolve({ success: true });
    await settle();
    expect(ended).toBe(true);
    // Tagging, background work and indexing.
    expect(alive).toHaveLength(3);
  });

  test("holds a caller that waits for the indexing", async () => {
    const background = deferred();
    const { logic, calls } = setUp({
      enrich: () => ({
        requiredResult: { success: true, updated: true },
        backgroundResult: background.promise,
      }),
    });
    let finished = false;
    const call = logic
      .enrichContent({
        entity_id: "entity",
        type: "reddit",
        waitForIndexing: true,
      })
      .then(() => {
        finished = true;
      });

    await settle();
    expect(finished).toBe(false);
    background.resolve({ success: true, updated: true });
    await call;
    expect(calls).toContain("index-content");
  });

  test("reports a background failure and still indexes the required part", async () => {
    const background = deferred();
    const { logic, calls, captured } = setUp({
      enrich: () => ({
        requiredResult: { success: true, updated: true },
        backgroundResult: background.promise,
      }),
    });

    await logic.enrichContent({ entity_id: "entity", type: "reddit" });
    background.reject(new Error("summary failed"));
    await settle();

    expect(captured).toEqual([
      {
        error: new Error("summary failed"),
        context: "async-enrichment:reddit:background-enrichment",
      },
    ]);
    expect(calls).toContain("index-content");
  });

  test.each(["web", "substack"])(
    "of a %s page does not delay the indexing",
    async (type) => {
      const background = deferred();
      enrichWebContent.mockResolvedValue({
        requiredResult: { success: true, updated: true },
        backgroundResult: background.promise,
      });
      const { logic, calls, tracked } = setUp({ tracked: true });

      await logic.enrichContent({ entity_id: "entity", type });

      expect(calls.filter((name) => name === "index-content")).toHaveLength(1);
      expect(tracked.map((task) => task.contextLabel)).toEqual([
        "enrich-content:auto-tag-content",
        `enrich-content:${type}:background`,
        `enrich-content:${type}:index-content`,
      ]);
      background.resolve({ success: true, updated: true });
      await settle();
      expect(calls.filter((name) => name === "index-content")).toHaveLength(1);
    },
  );

  test("is not background work when both parts are the same", async () => {
    const required = Promise.resolve({ success: true, updated: true });
    const { logic, calls, tracked } = setUp({
      tracked: true,
      enrich: () => ({ requiredResult: required, backgroundResult: required }),
    });

    await logic.enrichContent({ entity_id: "entity", type: "reddit" });

    expect(calls).toContain("index-content");
    expect(tracked.map((task) => task.contextLabel)).not.toContain(
      "enrich-content:reddit:background",
    );
  });
});

describe("an enrichment that starts with the insert", () => {
  const insert = { entity_id: "entity", type: "pdf", reason: "insert" };

  test("waits until the entity is visible", async () => {
    vi.useFakeTimers();
    const visible = [false, false, true, true];
    const { logic, calls, warnings } = setUp({
      contentEnrichment: { hasContentEntity: () => visible.shift() },
    });

    const call = logic.enrichContent(insert);
    await vi.advanceTimersByTimeAsync(299);
    expect(calls).toEqual(["hasContentEntity", "hasContentEntity"]);
    await vi.advanceTimersByTimeAsync(1);
    await call;

    expect(calls).toEqual([
      "hasContentEntity",
      "hasContentEntity",
      "hasContentEntity",
      "setStatus",
      "hasContentEntity",
      "getContentEntity",
      "auto-tag-content",
      "index-content",
    ]);
    expect(warnings).toEqual([]);
  });

  test("does not index an entity that never becomes visible", async () => {
    vi.useFakeTimers();
    const { logic, calls, warnings } = setUp({
      contentEnrichment: { hasContentEntity: () => false },
    });

    const call = logic.enrichContent(insert);
    await vi.runAllTimersAsync();

    await expect(call).resolves.toMatchObject({ success: true });
    expect(calls).toEqual(Array(20).fill("hasContentEntity"));
    expect(warnings).toEqual([
      "Skipping synthetic metadata rewrite because the content entity never became visible after insert",
      "Skipping index-content handoff because the content entity never became visible after insert",
    ]);
  });
});
