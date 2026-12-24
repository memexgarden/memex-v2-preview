import { loadFacebookTomBilyeuPostFixture } from "@app/common/features/testing/utils/facebook-fixtures";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { TestOpenRouterService } from "../../core/tests/test-open-router-service";
import type { OpenRouterChatOptions } from "../../open-router/types";
import type {
  ContentEntityRecord,
  ExtractionBatchJobRecord,
  NamedEntityIndexingJob,
  NamedEntityIndexingStorageInterface as StorageInterface,
  SearchChunkRecord,
  StagedMentionWrite,
} from "../storage/types";
import type {
  PersistNamedEntityResolutionParams,
  ResolveNamedEntityMentionsParams,
} from "../types";
import { NamedEntityIndexingLogic } from "./named-entity-indexing-logic";

const UNFINISHED = [
  "pending_extraction",
  "extracting",
  "pending_resolution",
  "resolving",
];
const CONTENT_ID = "content-1";
const GENERATION = "generation-1";

const post = loadFacebookTomBilyeuPostFixture().expected;
const paragraphs = post.text.split("\n\n");
const CLAUDE_TEXT = findParagraph("a laptop and Claude");
const RESEARCH_TEXT = findParagraph("Reddit threads");
const COMPANY_TEXT = findParagraph("Quest Nutrition");
const COMPANY = "Quest Nutrition";
const NAMES_IN_POST = [
  { name: "Claude", kind: "product" },
  { name: "Reddit", kind: "organization" },
  { name: "Amazon", kind: "organization" },
  { name: COMPANY, kind: "organization" },
] as const;

function findParagraph(phrase: string): string {
  return paragraphs.find((text) => text.includes(phrase))!;
}

type LogFields = Record<string, unknown>;
type RequestUnit = { unitId: string; text: string };

function readUnits(options: OpenRouterChatOptions): RequestUnit[] {
  const content = options.messages.find(({ role }) => role === "user")?.content;
  return (JSON.parse(String(content)) as { units: RequestUnit[] }).units;
}

function answerWithNamesInText(options: OpenRouterChatOptions) {
  const mentions = readUnits(options).flatMap((unit) =>
    NAMES_IN_POST.filter(({ name }) => unit.text.includes(name)).map(
      ({ name, kind }) => ({
        unitId: unit.unitId,
        mentionText: name,
        canonicalNameGuess: name,
        kind,
        extractionCertainty: "likely",
      }),
    ),
  );
  return { content: JSON.stringify({ mentions }) };
}

type IndexingJobState = NamedEntityIndexingJob & Record<string, unknown>;
type BatchState = ExtractionBatchJobRecord & {
  id: string;
} & Record<string, unknown>;

class InMemoryIndexingStorage implements StorageInterface {
  jobs: IndexingJobState[] = [];
  batches: BatchState[] = [];
  stagedMentions: StagedMentionWrite[] = [];
  contentEntity: ContentEntityRecord | null = null;
  chunks: SearchChunkRecord[] = [];
  statusHistory: string[] = [];

  async loadContentEntity() {
    return this.contentEntity;
  }
  async updateContentEntityMetadata(params: {
    metadata: Record<string, unknown>;
  }) {
    this.contentEntity!.metadata = params.metadata;
    this.statusHistory.push(`content:${params.metadata.named_entity_status}`);
  }
  async loadSearchChunks() {
    return this.chunks;
  }
  async hasExtractionBatchJobs(jobId: string) {
    return this.batches.some((batch) => batch.parentJobId === jobId);
  }
  async insertExtractionBatchJobs(records: ExtractionBatchJobRecord[]) {
    this.batches.push(
      ...records.map((record) => ({
        ...record,
        id: `batch-${record.batchIndex}`,
      })),
    );
  }
  loadUnfinishedIndexingJob(jobId: string) {
    return Effect.sync(() => {
      const job = this.jobs.find(
        ({ id, status }) => id === jobId && UNFINISHED.includes(status),
      );
      return job ? { ...job } : null;
    });
  }
  listUnfinishedIndexingJobIds() {
    return Effect.sync(() =>
      this.jobs
        .filter(({ status }) => UNFINISHED.includes(status))
        .map(({ id }) => id),
    );
  }
  updateUnfinishedIndexingJob(
    jobId: string,
    update: Parameters<StorageInterface["updateUnfinishedIndexingJob"]>[1],
  ) {
    return Effect.sync(() => {
      const job = this.jobs.find(({ id }) => id === jobId)!;
      if (!UNFINISHED.includes(job.status)) return false;
      Object.assign(job, update);
      if (update.status) this.statusHistory.push(`job:${update.status}`);
      return true;
    });
  }
  async updateExtractionBatchJob(
    batchId: string,
    update: Parameters<StorageInterface["updateExtractionBatchJob"]>[1],
  ) {
    Object.assign(
      this.batches.find(({ id }) => id === batchId)!,
      update,
    );
    this.statusHistory.push(`${batchId}:${update.status}`);
  }
  async clearStagedMentions(batchId: string) {
    this.stagedMentions = this.stagedMentions.filter(
      (mention) => mention.batchJobId !== batchId,
    );
  }
  async insertStagedMentions(records: StagedMentionWrite[]) {
    this.stagedMentions.push(...records);
  }
  loadUnfinishedExtractionBatches(jobId: string) {
    return Effect.sync(() =>
      this.batches
        .filter(
          (batch) =>
            batch.parentJobId === jobId && batch.status !== "completed",
        )
        .map((batch) => ({ ...batch })),
    );
  }
  async loadStagedMentions() {
    return this.stagedMentions;
  }
  async loadExtractionBatchUnits(jobId: string) {
    return this.batches
      .filter((batch) => batch.parentJobId === jobId)
      .map(({ units }) => units);
  }
}

function setupTest(
  options: {
    verbose?: boolean;
    maxAttempts?: number;
    attempts?: number;
    extractionRequestConcurrency?: number;
  } = {},
) {
  const storage = new InMemoryIndexingStorage();
  storage.contentEntity = {
    id: CONTENT_ID,
    type: "facebook-post",
    metadata: {
      author_name: post.authorName,
      named_entity_generation_id: GENERATION,
    },
  };
  storage.jobs = [
    {
      id: "job-1",
      entityId: CONTENT_ID,
      userId: "user-1",
      indexingGenerationId: GENERATION,
      status: "pending_extraction",
      attempts: options.attempts ?? 0,
      maxAttempts: options.maxAttempts ?? 3,
    },
  ];
  storage.chunks = [CLAUDE_TEXT, RESEARCH_TEXT, COMPANY_TEXT].map(
    (text, ordinal) => ({
      id: `chunk-${ordinal}`,
      chunkType: "text",
      ordinal,
      text,
      metadata: { anchor_selector_content_id: `selector-${ordinal}` },
    }),
  );
  const openRouter = new TestOpenRouterService();
  openRouter.setMockResponse("chat", async (request) =>
    answerWithNamesInText(request),
  );
  const logs: Array<{ message: string; fields?: LogFields }> = [];
  const log = (message: string, fields?: LogFields) => {
    logs.push({ message, fields });
  };
  const resolution = {
    received: [] as ResolveNamedEntityMentionsParams[],
    persisted: [] as PersistNamedEntityResolutionParams[],
    beforeResult: async () => {},
    async resolveMentions(params: ResolveNamedEntityMentionsParams) {
      this.received.push(params);
      await this.beforeResult();
      return {
        resolvedMentions: params.mentions.map((mention) => ({
          ...mention,
          namedEntityId: `entity:${mention.canonicalNameGuess}`,
          canonicalName: mention.canonicalNameGuess,
        })),
        skippedMentions: [],
      };
    },
    async persistResolution(params: PersistNamedEntityResolutionParams) {
      this.persisted.push(params);
    },
  };
  const logic = new NamedEntityIndexingLogic({
    storage: { namedEntitiesIndexing: storage },
    services: {
      openRouter,
      logger: { debug: log, info: log, warn: log, error: log },
    },
    contentBodies: {
      offloadMetadataBodies: async (_entityId, metadata) => metadata,
    },
    // One unit in each batch: the author metadata, then the three paragraphs.
    batchLimits: { maxBatchUnits: 1 },
    extractionRequestConcurrency: options.extractionRequestConcurrency ?? 20,
    retryBaseDelayMs: 1,
    batchLogging: { isVitest: false, verbose: options.verbose ?? false },
    resolution,
  });
  const index = () => Effect.runPromise(logic.indexJob("job-1"));
  return { storage, openRouter, logs, resolution, logic, index };
}

describe("NamedEntityIndexingLogic", () => {
  it("extracts each batch, then resolves the mentions in the same run", async () => {
    const { storage, openRouter, resolution, index, logs } = setupTest({
      verbose: true,
    });

    expect(await index()).toBe("completed");

    expect(storage.batches.map(({ status }) => status)).toEqual(
      Array(4).fill("completed"),
    );
    expect(storage.batches[1].units).toEqual([
      {
        unitId: "chunk-0",
        text: CLAUDE_TEXT,
        searchChunkId: "chunk-0",
        selectorContentEntityId: "selector-0",
        metadata: { anchor_selector_content_id: "selector-0" },
      },
    ]);
    expect(
      storage.stagedMentions.map((mention) => [
        mention.batchJobId,
        mention.searchChunkId,
        mention.selectorContentEntityId,
        mention.normalizedMention,
      ]),
    ).toEqual([
      ["batch-1", "chunk-0", "selector-0", "claude"],
      ["batch-2", "chunk-1", "selector-1", "reddit"],
      ["batch-2", "chunk-1", "selector-1", "amazon"],
      ["batch-3", "chunk-2", "selector-2", "quest nutrition"],
    ]);
    expect(resolution.received[0].contentRow).toMatchObject({
      id: CONTENT_ID,
      author_name: post.authorName,
    });
    expect(resolution.received[0].unitsById.get("chunk-2")?.text).toBe(
      COMPANY_TEXT,
    );
    expect(
      resolution.persisted[0].resolvedMentions.map(
        ({ mentionText }) => mentionText,
      ),
    ).toEqual(["Claude", "Reddit", "Amazon", COMPANY]);
    expect(
      storage.statusHistory.filter((entry) => !entry.startsWith("batch")),
    ).toEqual([
      "job:extracting",
      "content:extracting",
      "job:resolving",
      "content:resolving",
      "job:completed",
      "content:completed",
    ]);
    expect(storage.jobs[0]).toMatchObject({ attempts: 1, last_error: null });
    expect(
      logs.flatMap(({ fields }) => (fields?.batchJobId ? fields.status : [])),
    ).toEqual([...Array(4).fill("started"), ...Array(4).fill("completed")]);

    // A repeated call must not pay for the item again.
    expect(await index()).toBe("already_ended");
    expect(openRouter.chatCalls).toHaveLength(4);
    expect(resolution.persisted).toHaveLength(1);
  });

  it("resumes with only the batches that did not finish", async () => {
    // One request at a time, so the last batch does not start.
    const { storage, openRouter, index, resolution, logic } = setupTest({
      extractionRequestConcurrency: 1,
    });
    const controller = new AbortController();
    openRouter.setMockResponse("chat", async (request) => {
      if (readUnits(request)[0].unitId === "chunk-1") {
        controller.abort();
        return new Promise<never>(() => {});
      }
      return answerWithNamesInText(request);
    });
    await expect(
      Effect.runPromise(logic.indexJob("job-1"), { signal: controller.signal }),
    ).rejects.toThrow();

    // The stop is no failure and does not use up an attempt.
    expect(storage.jobs[0]).toMatchObject({
      status: "extracting",
      attempts: 0,
    });
    const unfinished = storage.batches.filter(
      ({ status }) => status !== "completed",
    );
    expect(unfinished.map(({ id }) => id)).toEqual(["batch-2", "batch-3"]);

    const requested: string[] = [];
    openRouter.setMockResponse("chat", async (request) => {
      requested.push(readUnits(request)[0].unitId);
      return answerWithNamesInText(request);
    });
    expect(await index()).toBe("completed");
    expect(requested).toEqual(["chunk-1", "chunk-2"]);
    expect(
      resolution.persisted[0].resolvedMentions
        .map(({ mentionText }) => mentionText)
        .sort(),
    ).toEqual(["Amazon", "Claude", COMPANY, "Reddit"]);
  });

  it("stores an answer that arrived before the stop, so it is not paid again", async () => {
    const { storage, openRouter, index, logic } = setupTest({
      extractionRequestConcurrency: 1,
    });
    const requested: string[] = [];
    openRouter.setMockResponse("chat", async (request) => {
      requested.push(readUnits(request)[0].unitId);
      return answerWithNamesInText(request);
    });
    const controller = new AbortController();
    const store = storage.insertStagedMentions.bind(storage);
    storage.insertStagedMentions = async (records) => {
      controller.abort();
      await store(records);
    };
    await expect(
      Effect.runPromise(logic.indexJob("job-1"), { signal: controller.signal }),
    ).rejects.toThrow();
    storage.insertStagedMentions = store;

    expect(await index()).toBe("completed");

    expect(requested).toHaveLength(4);
    expect(new Set(requested).size).toBe(4);
  });

  it("keeps the extraction requests of all items within the limit", async () => {
    const { storage, openRouter, logic } = setupTest({
      extractionRequestConcurrency: 3,
    });
    storage.jobs.push({ ...storage.jobs[0], id: "job-2" });
    let running = 0;
    let highest = 0;
    openRouter.setMockResponse("chat", async (request) => {
      running += 1;
      highest = Math.max(highest, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
      return answerWithNamesInText(request);
    });

    await Promise.all(
      ["job-1", "job-2"].map((id) => Effect.runPromise(logic.indexJob(id))),
    );

    expect(highest).toBe(3);
  });

  it("resolves one item at a time", async () => {
    const { storage, resolution, logic } = setupTest();
    storage.jobs.push({ ...storage.jobs[0], id: "job-2" });
    let running = 0;
    let highest = 0;
    resolution.beforeResult = async () => {
      running += 1;
      highest = Math.max(highest, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
    };

    await Promise.all(
      ["job-1", "job-2"].map((id) => Effect.runPromise(logic.indexJob(id))),
    );

    expect(resolution.received).toHaveLength(2);
    expect(highest).toBe(1);
  });

  it("repeats only a batch that timed out", async () => {
    const { storage, openRouter, index, logs } = setupTest();
    const requested: string[] = [];
    openRouter.setMockResponse("chat", async (request) => {
      const { unitId } = readUnits(request)[0];
      requested.push(unitId);
      if (
        unitId === "chunk-1" &&
        requested.filter((id) => id === unitId).length === 1
      ) {
        throw new DOMException("Signal timed out.", "TimeoutError");
      }
      return answerWithNamesInText(request);
    });

    expect(await index()).toBe("completed");

    expect(requested.filter((id) => id === "chunk-1")).toHaveLength(2);
    expect(requested).toHaveLength(5);
    expect(storage.jobs[0]).toMatchObject({ status: "completed", attempts: 2 });
    expect(storage.batches[2]).toMatchObject({
      status: "completed",
      attempts: 1,
    });
    expect(
      logs.find(({ message }) => message.endsWith("batch timed out"))?.fields,
    ).toMatchObject({
      contentEntityId: CONTENT_ID,
      batchJobId: "batch-2",
      attempt: 1,
      unitCount: 1,
      charCount: RESEARCH_TEXT.length,
    });
  });

  it("fails the job with its error after the last attempt", async () => {
    const { storage, openRouter, index } = setupTest({ maxAttempts: 2 });
    openRouter.setMockResponse("chat", { content: "not JSON" });

    expect(await index()).toBe("failed");

    const lastError = "Named entity extraction response is invalid JSON";
    expect(openRouter.chatCalls).toHaveLength(8);
    expect(storage.batches[0]).toMatchObject({
      status: "failed",
      attempts: 2,
      last_error: lastError,
    });
    expect(storage.jobs[0]).toMatchObject({
      status: "failed",
      attempts: 2,
      last_error: lastError,
      finished_at: expect.any(String),
    });
    expect(storage.contentEntity?.metadata).toMatchObject({
      author_name: post.authorName,
      named_entity_status: "failed",
      named_entity_error: lastError,
    });
  });

  it("repeats a failed resolution without new extraction requests", async () => {
    const { storage, openRouter, resolution, index } = setupTest();
    resolution.beforeResult = async () => {
      if (resolution.received.length === 1) throw new Error("Unavailable");
    };

    expect(await index()).toBe("completed");

    expect(openRouter.chatCalls).toHaveLength(4);
    expect(storage.jobs[0].attempts).toBe(2);
    expect(resolution.persisted).toHaveLength(1);
  });

  it("fails a job whose last attempt ended with the process", async () => {
    const { storage, openRouter, index } = setupTest({ attempts: 3 });
    storage.jobs[0].status = "extracting";

    expect(await index()).toBe("failed");

    expect(openRouter.chatCalls).toEqual([]);
    expect(storage.jobs[0]).toMatchObject({
      status: "failed",
      last_error: "The process stopped during the last attempt",
    });
  });

  it("cancels a job of an old generation or of deleted content without an AI request", async () => {
    const stale = setupTest();
    stale.storage.contentEntity!.metadata = {
      named_entity_generation_id: "generation-2",
    };
    const deleted = setupTest();
    deleted.storage.contentEntity = null;

    expect(await stale.index()).toBe("cancelled");
    expect(await deleted.index()).toBe("cancelled");

    expect(stale.storage.jobs[0]).toMatchObject({
      status: "cancelled",
      last_error: "Named entity indexing generation is stale",
    });
    expect(deleted.storage.jobs[0]).toMatchObject({
      status: "cancelled",
      last_error: "Content entity no longer exists",
    });
    expect(stale.openRouter.chatCalls).toEqual([]);
    expect(deleted.openRouter.chatCalls).toEqual([]);
  });

  it("does not persist a resolution when a newer generation started", async () => {
    const { storage, resolution, index } = setupTest();
    resolution.beforeResult = async () => {
      storage.jobs[0].status = "cancelled";
      storage.jobs[0].last_error = "Superseded";
      storage.contentEntity!.metadata = {
        named_entity_generation_id: "generation-2",
      };
    };

    expect(await index()).toBe("cancelled");

    expect(resolution.persisted).toEqual([]);
    expect(storage.jobs[0]).toMatchObject({
      status: "cancelled",
      last_error: "Superseded",
    });
    expect(storage.contentEntity?.metadata).toEqual({
      named_entity_generation_id: "generation-2",
    });
  });
});
