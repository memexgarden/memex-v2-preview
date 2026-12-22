import type { LogFields } from "@app/common/features/core/services/types";
import { loadFacebookTomBilyeuPostFixture } from "@app/common/features/testing/facebook-fixtures";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TestOpenRouterService } from "../../core/tests/test-services";
import type { OpenRouterChatOptions } from "../../open-router/types";
import type {
  ContentEntityRecord,
  ExtractionBatchJobRecord,
  NamedEntityIndexingJob,
  NamedEntityIndexingStorageInterface as StorageInterface,
  SearchChunkRecord,
  StagedMentionWrite,
} from "../storage/named-entity-indexing-storage";
import type {
  PersistNamedEntityResolutionParams,
  ResolveNamedEntityMentionsParams,
} from "../types";
import { NamedEntityIndexingLogic } from "./named-entity-indexing-logic";

const NOW = "2026-10-12T08:00:00.000Z";
const AFTER_FIRST_BACKOFF = "2026-10-12T08:00:30.000Z";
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
  next_retry_at?: string | null;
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
  async updateIndexingJob(
    jobId: string,
    update: Parameters<StorageInterface["updateIndexingJob"]>[1],
  ) {
    Object.assign(
      this.jobs.find(({ id }) => id === jobId)!,
      update,
    );
    this.statusHistory.push(`job:${update.status}`);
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
  async loadPendingExtractionBatches(jobId: string) {
    return this.batches.filter(
      (batch) =>
        batch.parentJobId === jobId &&
        batch.status === "pending" &&
        (!batch.next_retry_at ||
          batch.next_retry_at <= new Date().toISOString()),
    );
  }
  async loadNextPendingExtractionBatchRetryAt(
    jobId: string,
    { nullsFirst = true }: { nullsFirst?: boolean } = {},
  ) {
    const pending = this.batches.filter(
      (batch) => batch.parentJobId === jobId && batch.status === "pending",
    );
    const times = pending
      .flatMap((batch) => (batch.next_retry_at ? [batch.next_retry_at] : []))
      .sort();
    return nullsFirst && times.length < pending.length
      ? null
      : (times[0] ?? null);
  }
  async resetRunningExtractionBatches(jobId: string) {
    for (const batch of this.batches) {
      if (batch.parentJobId === jobId && batch.status === "running") {
        batch.status = "pending";
      }
    }
  }
  async loadExtractionBatchStatusCounts(jobId: string) {
    const counts = new Map<string, number>();
    for (const batch of this.batches) {
      if (batch.parentJobId === jobId) {
        counts.set(batch.status, (counts.get(batch.status) ?? 0) + 1);
      }
    }
    return counts;
  }
  async claimExtractionJobs(limit: number) {
    return this.jobs
      .filter(({ status }) => status === "pending_extraction")
      .slice(0, limit);
  }
  async claimResolutionJob() {
    return (
      this.jobs.find(({ status }) => status === "pending_resolution") ?? null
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

function setupTest(options: { verbose?: boolean; maxAttempts?: number } = {}) {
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
      attempts: 0,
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
    batchLogging: { isVitest: false, verbose: options.verbose ?? false },
    resolution,
  });
  return { storage, openRouter, logs, resolution, logic };
}

describe("NamedEntityIndexingLogic", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(NOW) });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("stages the mentions of each batch and queues the job for resolution", async () => {
    const { storage, logic, logs } = setupTest({ verbose: true });

    await expect(logic.drainExtractionJobs({ limit: 1 })).resolves.toEqual({
      claimed: 1,
      completed: 1,
      failed: 0,
    });

    expect(storage.jobs[0]).toMatchObject({
      status: "pending_resolution",
      extraction_finished_at: NOW,
    });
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
        mention.unitId,
        mention.searchChunkId,
        mention.selectorContentEntityId,
        mention.mentionText,
        mention.normalizedMention,
      ]),
    ).toEqual([
      ["batch-1", "chunk-0", "chunk-0", "selector-0", "Claude", "claude"],
      ["batch-2", "chunk-1", "chunk-1", "selector-1", "Reddit", "reddit"],
      ["batch-2", "chunk-1", "chunk-1", "selector-1", "Amazon", "amazon"],
      [
        "batch-3",
        "chunk-2",
        "chunk-2",
        "selector-2",
        COMPANY,
        "quest nutrition",
      ],
    ]);
    expect(storage.statusHistory.slice(-2)).toEqual([
      "job:pending_resolution",
      "content:pending_resolution",
    ]);
    expect(
      logs.flatMap(({ fields }) => (fields?.batchJobId ? fields.status : [])),
    ).toEqual([...Array(4).fill("started"), ...Array(4).fill("completed")]);
  });

  it("replaces the staged mentions of a batch and drops mentions of unknown units", async () => {
    const { storage, openRouter, logic } = setupTest();
    storage.chunks = storage.chunks.slice(0, 1);
    await logic.drainExtractionJobs({});
    expect(storage.stagedMentions).toHaveLength(1);
    storage.jobs[0].status = "pending_extraction";
    storage.batches[1].status = "running";
    openRouter.setMockResponse("chat", {
      content: JSON.stringify({
        mentions: [{ unitId: "other-unit", mentionText: "Claude" }],
      }),
    });

    await logic.drainExtractionJobs({});

    expect(storage.stagedMentions).toEqual([]);
    expect(storage.batches[1].status).toBe("completed");
    expect(storage.jobs[0].status).toBe("pending_resolution");
  });

  it("shares the batch concurrency of unclaimed jobs with the claimed job", async () => {
    const { openRouter, logic } = setupTest();
    let running = 0;
    let highest = 0;
    openRouter.setMockResponse("chat", async (request) => {
      running += 1;
      highest = Math.max(highest, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
      return answerWithNamesInText(request);
    });

    await logic.drainExtractionJobs({ limit: 3, batchConcurrency: 1 });

    expect(highest).toBe(3);
  });

  it("waits for the backoff of a failed batch, then finishes the job", async () => {
    const { storage, openRouter, logic, logs } = setupTest();
    openRouter.setMockResponse("chat", async (request) => {
      if (readUnits(request)[0].unitId === "chunk-1") {
        throw new DOMException("Signal timed out.", "TimeoutError");
      }
      return answerWithNamesInText(request);
    });

    await expect(
      logic.drainExtractionJobs({ limit: 1, batchConcurrency: 3 }),
    ).resolves.toEqual({ claimed: 1, completed: 0, failed: 0 });

    // The first group of three has the failure. The last batch did not start.
    expect(storage.batches.map(({ status }) => status)).toEqual([
      "completed",
      "completed",
      "pending",
      "pending",
    ]);
    expect(storage.batches[2]).toMatchObject({
      attempts: 1,
      last_error: "Signal timed out.",
      next_retry_at: AFTER_FIRST_BACKOFF,
      finished_at: null,
    });
    expect(storage.jobs[0]).toMatchObject({
      status: "pending_extraction",
      attempts: 0,
      last_error: "Signal timed out.",
      next_retry_at: AFTER_FIRST_BACKOFF,
    });
    expect(
      logs.find(({ message }) => message.endsWith("batch timed out"))?.fields,
    ).toEqual({
      contentEntityId: CONTENT_ID,
      parentJobId: "job-1",
      indexingGenerationId: GENERATION,
      batchJobId: "batch-2",
      batchIndex: 2,
      contentType: "facebook-post",
      attempt: 1,
      maxAttempts: 3,
      unitCount: 1,
      charCount: RESEARCH_TEXT.length,
      units: [
        {
          unitId: "chunk-1",
          searchChunkId: "chunk-1",
          selectorContentEntityId: "selector-1",
          chars: RESEARCH_TEXT.length,
        },
      ],
    });
    expect(
      logs.filter(({ message }) => message.endsWith("batch timing")),
    ).toEqual([
      expect.objectContaining({
        fields: expect.objectContaining({
          status: "failed",
          batchJobId: "batch-2",
        }),
      }),
    ]);

    // Before the backoff ends only the batch that did not start can run.
    await logic.drainExtractionJobs({});
    expect(storage.jobs[0]).toMatchObject({
      status: "pending_extraction",
      next_retry_at: AFTER_FIRST_BACKOFF,
    });

    vi.setSystemTime(new Date(AFTER_FIRST_BACKOFF));
    openRouter.setMockResponse("chat", async (request) =>
      answerWithNamesInText(request),
    );
    await expect(logic.drainExtractionJobs({})).resolves.toMatchObject({
      completed: 1,
    });
    expect(storage.jobs[0].status).toBe("pending_resolution");
  });

  it("fails the job when a batch has no attempts left", async () => {
    const { storage, openRouter, logic } = setupTest({ maxAttempts: 1 });
    openRouter.setMockResponse("chat", { content: "not JSON" });

    await expect(logic.drainExtractionJobs({})).resolves.toMatchObject({
      completed: 0,
    });

    const lastError = "Named entity extraction response is invalid JSON";
    expect(storage.batches[0]).toMatchObject({
      status: "failed",
      attempts: 1,
      next_retry_at: null,
      finished_at: NOW,
    });
    expect(storage.jobs[0]).toMatchObject({
      status: "failed",
      attempts: 1,
      last_error: lastError,
      next_retry_at: null,
      finished_at: NOW,
    });
    expect(storage.contentEntity?.metadata).toMatchObject({
      author_name: post.authorName,
      named_entity_status: "failed",
      named_entity_error: lastError,
    });
  });

  it("cancels a job of an old generation or of deleted content without an AI request", async () => {
    const stale = setupTest();
    stale.storage.contentEntity!.metadata = {
      named_entity_generation_id: "generation-2",
    };
    const deleted = setupTest();
    deleted.storage.contentEntity = null;

    await stale.logic.drainExtractionJobs({});
    await deleted.logic.drainExtractionJobs({});

    expect(stale.storage.jobs[0]).toMatchObject({
      status: "cancelled",
      last_error: "Named entity indexing generation is stale",
      finished_at: NOW,
    });
    expect(deleted.storage.jobs[0]).toMatchObject({
      status: "cancelled",
      last_error: "Content entity no longer exists",
    });
    expect(stale.openRouter.chatCalls).toEqual([]);
    expect(deleted.openRouter.chatCalls).toEqual([]);
  });

  it("resolves the staged mentions once and completes the job", async () => {
    const { storage, resolution, logic } = setupTest();
    await logic.drainExtractionJobs({});
    storage.stagedMentions.push(
      { ...storage.stagedMentions[0] },
      { ...storage.stagedMentions[0], extractionCertainty: "not-a-certainty" },
    );

    await expect(logic.drainResolutionJobs()).resolves.toEqual({
      claimed: 1,
      completed: 1,
      failed: 0,
    });

    expect(
      resolution.received[0].mentions.map(({ mentionText }) => mentionText),
    ).toEqual(["Claude", "Reddit", "Amazon", COMPANY]);
    expect(resolution.received[0].contentRow).toMatchObject({
      id: CONTENT_ID,
      author_name: post.authorName,
    });
    expect(resolution.received[0].unitsById.get("chunk-2")).toEqual({
      unitId: "chunk-2",
      text: COMPANY_TEXT,
      searchChunkId: "chunk-2",
      selectorContentEntityId: "selector-2",
      metadata: { anchor_selector_content_id: "selector-2" },
    });
    expect(resolution.persisted).toHaveLength(1);
    expect(storage.jobs[0]).toMatchObject({
      status: "completed",
      resolution_finished_at: NOW,
      finished_at: NOW,
    });
    expect(storage.contentEntity?.metadata).toMatchObject({
      named_entity_status: "completed",
      named_entity_completed_at: NOW,
    });
    await expect(logic.drainResolutionJobs()).resolves.toEqual({
      claimed: 0,
      completed: 0,
      failed: 0,
    });
  });

  it("does not persist a resolution when a newer generation started", async () => {
    const { storage, resolution, logic } = setupTest();
    await logic.drainExtractionJobs({});
    resolution.beforeResult = async () => {
      storage.contentEntity!.metadata = {
        named_entity_generation_id: "generation-2",
      };
    };

    await expect(logic.drainResolutionJobs()).resolves.toEqual({
      claimed: 1,
      completed: 0,
      failed: 0,
    });

    expect(resolution.persisted).toEqual([]);
    expect(storage.jobs[0]).toMatchObject({
      status: "cancelled",
      last_error: "Named entity indexing generation became stale",
    });
  });

  it("queues the job again after a resolution failure", async () => {
    const { storage, resolution, logic } = setupTest();
    await logic.drainExtractionJobs({});
    resolution.beforeResult = async () => {
      throw new Error("Unavailable");
    };

    await expect(logic.drainResolutionJobs()).resolves.toEqual({
      claimed: 1,
      completed: 0,
      failed: 1,
    });

    expect(storage.jobs[0]).toMatchObject({
      status: "pending_extraction",
      attempts: 1,
      last_error: "Unavailable",
      next_retry_at: AFTER_FIRST_BACKOFF,
      finished_at: null,
    });
    expect(storage.contentEntity?.metadata).toMatchObject({
      named_entity_status: "queued",
      named_entity_error: "Unavailable",
    });
  });
});
