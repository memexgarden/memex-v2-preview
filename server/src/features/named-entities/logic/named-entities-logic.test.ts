import type { LogFields } from "@app/common/features/core/services/types";
import { loadFacebookTomBilyeuPostFixture } from "@app/common/features/testing/facebook-fixtures";
import { describe, expect, it } from "vitest";
import { TestOpenRouterService } from "../../core/tests/test-services";
import type { OpenRouterChatOptions } from "../../open-router/types";
import type {
  ContentEntityNamedEntityRecord,
  NamedEntitiesStorageInterface,
  NamedEntityCandidateRecord,
  NamedEntityEvidenceRecord,
  NamedEntitySkippedMentionRecord,
} from "../storage/named-entities-storage";
import type { QdrantNamedEntitiesStorageInterface } from "../storage/qdrant-named-entities-storage";
import type { ExtractedMention } from "../types";
import { NamedEntitiesLogic } from "./named-entities-logic";

const post = loadFacebookTomBilyeuPostFixture().expected;
const paragraphs = post.text.split("\n\n");
const CLAUDE_TEXT = findParagraph("a laptop and Claude");
const RESEARCH_TEXT = findParagraph("Reddit threads");
const COMPANY_TEXT = findParagraph("Quest Nutrition");
const NAMES_IN_POST = [
  { name: "Claude", kind: "product" },
  { name: "Reddit", kind: "organization" },
  { name: "Amazon", kind: "organization" },
  { name: "Quest Nutrition", kind: "organization" },
] as const;

function findParagraph(phrase: string): string {
  return paragraphs.find((text) => text.includes(phrase))!;
}

type AliasRow = Parameters<NamedEntitiesStorageInterface["upsertAlias"]>[0];

class InMemoryNamedEntitiesStorage implements NamedEntitiesStorageInterface {
  entities: NamedEntityCandidateRecord[] = [];
  aliases: AliasRow[] = [];
  evidence: NamedEntityEvidenceRecord[] = [];
  rollups: ContentEntityNamedEntityRecord[] = [];
  skipped: NamedEntitySkippedMentionRecord[] = [];
  refreshedEntityIds: string[] = [];

  /** Adds an entity that an earlier document created. */
  seed(entity: NamedEntityCandidateRecord, normalizedAliases: string[]) {
    this.entities.push(entity);
    for (const alias of normalizedAliases) {
      this.aliases.push({
        namedEntityId: entity.id,
        alias,
        normalizedAlias: alias,
        extractionCertainty: "likely",
        isPrimary: false,
      });
    }
  }
  private findByAlias(alias: string) {
    return this.entities.filter(({ id }) =>
      this.aliases.some(
        (row) => row.namedEntityId === id && row.normalizedAlias === alias,
      ),
    );
  }
  async findCandidatesByAliases(aliases: string[]) {
    return new Map(aliases.map((alias) => [alias, this.findByAlias(alias)]));
  }
  async findOrCreateByPrimaryAlias(
    params: Parameters<
      NamedEntitiesStorageInterface["findOrCreateByPrimaryAlias"]
    >[0],
  ) {
    const existing = this.findByAlias(params.normalizedPrimaryAlias).filter(
      ({ kind }) => kind === params.kind,
    );
    if (existing.length > 0) {
      return existing;
    }
    const entity = {
      id: `new-${this.entities.length + 1}`,
      canonicalName: params.canonicalName,
      kind: params.kind,
    };
    this.entities.push(entity);
    this.aliases.push({
      namedEntityId: entity.id,
      alias: params.canonicalName,
      normalizedAlias: params.normalizedPrimaryAlias,
      extractionCertainty: params.extractionCertainty,
      isPrimary: true,
    });
    return [entity];
  }
  private toRecord(row: AliasRow) {
    return {
      ...row,
      id: `alias:${row.namedEntityId}:${row.normalizedAlias}`,
      kind: this.entities.find(({ id }) => id === row.namedEntityId)!.kind,
    };
  }
  async findPrimaryAliasRecords(
    params: Parameters<
      NamedEntitiesStorageInterface["findPrimaryAliasRecords"]
    >[0],
  ) {
    const ids = params.candidates.map(({ id }) => id);
    return this.aliases
      .filter(
        (row) =>
          ids.includes(row.namedEntityId) &&
          row.normalizedAlias === params.normalizedPrimaryAlias,
      )
      .map((row) => this.toRecord(row));
  }
  async upsertAlias(row: AliasRow) {
    this.aliases.push(row);
    return this.toRecord(row);
  }
  async clearSkippedMentions() {
    this.skipped = [];
  }
  async insertSkippedMentions(records: NamedEntitySkippedMentionRecord[]) {
    this.skipped.push(...records);
  }
  async clearContentAssociations() {
    const ids = this.rollups.map(({ namedEntityId }) => namedEntityId);
    this.rollups = [];
    this.evidence = [];
    return ids;
  }
  async upsertContentEntityRollups(records: ContentEntityNamedEntityRecord[]) {
    this.rollups.push(...records);
  }
  async insertEvidence(records: NamedEntityEvidenceRecord[]) {
    this.evidence.push(...records);
  }
  async refreshUserRollupsForContent(params: { namedEntityIds: string[] }) {
    this.refreshedEntityIds = params.namedEntityIds;
  }
  async getUserNamedEntityIds() {
    return [];
  }
  async getFilterOptions() {
    return [];
  }
}

type EvaluatorCase = {
  mention: ExtractedMention;
  contentContext: { contentTitle?: string; textAroundMention?: string };
  candidates: NamedEntityCandidateRecord[];
};

function setupTest() {
  const storage = new InMemoryNamedEntitiesStorage();
  const openRouter = new TestOpenRouterService();
  openRouter.setMockResponse("chat", async (request) =>
    answerWithNamesInText(request),
  );
  const indexedAliases: string[] = [];
  const evaluator = {
    /** The cases of each request, in request order. */
    requests: [] as EvaluatorCase[][],
    choose: (_item: EvaluatorCase): string | undefined => undefined,
  };
  const logs: Array<{ message: string; fields?: LogFields }> = [];
  const log = (message: string, fields?: LogFields) => {
    logs.push({ message, fields });
  };
  const logic = new NamedEntitiesLogic({
    storage: {
      namedEntities: storage,
      namedEntitiesQdrant: {
        upsertAliases: async (records: Array<{ id: string }>) => {
          indexedAliases.push(...records.map(({ id }) => id));
        },
      } as Partial<QdrantNamedEntitiesStorageInterface> as QdrantNamedEntitiesStorageInterface,
    },
    services: {
      openRouter,
      logger: { debug: log, info: log, warn: log, error: log },
    },
    batchLimits: {},
    createEvaluator: () => ({
      hasApiKey: () => true,
      evaluate: async (options) => {
        const { cases } = JSON.parse(String(options.state)) as {
          cases: EvaluatorCase[];
        };
        evaluator.requests.push(cases);
        const answers = cases.flatMap((item, index) => {
          const choice = evaluator.choose(item);
          return choice ? [[String(index), { type: "choice", choice }]] : [];
        });
        return { answers: Object.fromEntries(answers) } as never;
      },
    }),
  });
  const index = (texts: string[], isCurrentGeneration?: () => boolean) =>
    logic.indexContentNamedEntities({
      userId: "user-1",
      contentEntityId: "content-1",
      contentType: "facebook-post",
      contentRow: {},
      chunks: texts.map((text, ordinal) => ({
        type: "chunk",
        text,
        searchChunkId: `chunk-${ordinal}`,
      })),
      isCurrentGeneration:
        isCurrentGeneration && (async () => isCurrentGeneration()),
    });
  const resolve = (
    mentions: ExtractedMention[],
    contentRow: Record<string, unknown> = {},
  ) =>
    logic.resolveMentions({
      userId: "user-1",
      contentRow,
      mentions,
      unitsById: new Map([
        ["post", { unitId: "post", text: post.text }],
        ["claude", { unitId: "claude", text: CLAUDE_TEXT }],
      ]),
    });
  return {
    storage,
    openRouter,
    indexedAliases,
    evaluator,
    logs,
    logic,
    index,
    resolve,
  };
}

function readUnits(options: OpenRouterChatOptions) {
  const content = options.messages.find(({ role }) => role === "user")?.content;
  return (
    JSON.parse(String(content)) as {
      units: Array<{ unitId: string; text: string }>;
    }
  ).units;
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

function mentionOf(
  mentionText: string,
  overrides: Partial<ExtractedMention> = {},
): ExtractedMention {
  return {
    unitId: "post",
    mentionText,
    canonicalNameGuess: mentionText,
    kind: "organization",
    extractionCertainty: "likely",
    ...overrides,
  };
}

describe("NamedEntitiesLogic", () => {
  it("creates, indexes and persists the entities that a post names", async () => {
    const { storage, indexedAliases, evaluator, logs, index } = setupTest();
    storage.rollups = [
      {
        contentEntityId: "content-1",
        namedEntityId: "previous",
        extractionCertainty: "likely",
        evidenceCount: 1,
      },
    ];

    await index([CLAUDE_TEXT, RESEARCH_TEXT, COMPANY_TEXT], () => true);

    expect(
      storage.entities.map(({ canonicalName, kind }) => [canonicalName, kind]),
    ).toEqual(NAMES_IN_POST.map(({ name, kind }) => [name, kind]));
    expect(indexedAliases).toEqual([
      "alias:new-1:claude",
      "alias:new-2:reddit",
      "alias:new-3:amazon",
      "alias:new-4:quest nutrition",
    ]);
    expect(
      storage.evidence.map((row) => [row.searchChunkId, row.namedEntityId]),
    ).toEqual([
      ["chunk-0", "new-1"],
      ["chunk-1", "new-2"],
      ["chunk-1", "new-3"],
      ["chunk-2", "new-4"],
    ]);
    expect(storage.refreshedEntityIds).toEqual([
      "previous",
      "new-1",
      "new-2",
      "new-3",
      "new-4",
    ]);
    expect(evaluator.requests).toEqual([]);
    expect(logs.at(-1)).toMatchObject({
      message: "Named entity indexing completed",
      fields: { mentionCount: 4, resolvedCount: 4, skippedCount: 0 },
    });
  });

  it("does not persist for a stale generation and clears content without text", async () => {
    const { storage, logs, index } = setupTest();
    await index([CLAUDE_TEXT]);
    expect(storage.rollups).toHaveLength(1);

    await index([COMPANY_TEXT], () => false);
    await index([], () => false);
    expect(storage.rollups[0].namedEntityId).toBe("new-1");
    expect(logs.at(-1)?.message).toBe(
      "Skipping named entity persistence for stale generation",
    );

    await index([]);
    expect(storage.rollups).toEqual([]);
    expect(storage.refreshedEntityIds).toEqual(["new-1"]);
  });

  it("retries the units of a timed-out batch one by one", async () => {
    const { storage, openRouter, index } = setupTest();
    const requestedUnits: string[][] = [];
    openRouter.setMockResponse("chat", async (request) => {
      const units = readUnits(request);
      requestedUnits.push(units.map(({ unitId }) => unitId));
      if (units.length > 1) {
        throw new DOMException("Signal timed out.", "TimeoutError");
      }
      return answerWithNamesInText(request);
    });

    await index([CLAUDE_TEXT, COMPANY_TEXT]);

    expect(requestedUnits).toEqual([
      ["chunk-0", "chunk-1"],
      ["chunk-0"],
      ["chunk-1"],
    ]);
    expect(storage.rollups).toHaveLength(2);
  });

  it("reports an extraction failure and keeps the stored associations", async () => {
    const { storage, openRouter, logs, index } = setupTest();
    await index([CLAUDE_TEXT]);
    const failure = new Error("Provider unavailable");
    openRouter.setMockResponse("chat", async () => {
      throw failure;
    });

    await expect(index([CLAUDE_TEXT, COMPANY_TEXT])).rejects.toBe(failure);

    expect(storage.rollups).toHaveLength(1);
    expect(logs.at(-1)).toEqual({
      message: "Skipping named entity indexing",
      fields: { contentEntityId: "content-1", error: failure },
    });
  });

  it("uses the only candidate of the same kind and stores the new aliases", async () => {
    const { storage, indexedAliases, evaluator, resolve } = setupTest();
    storage.seed(
      { id: "reddit", canonicalName: "Reddit", kind: "organization" },
      ["reddit"],
    );

    const { resolvedMentions } = await resolve([
      mentionOf("Reddit threads", { canonicalNameGuess: "Reddit" }),
      mentionOf("Quest Nutrition", { canonicalNameGuess: "Quest" }),
      // The first mention of the company made this alias in the same run.
      mentionOf("Quest Nutrition", { unitId: "claude" }),
    ]);

    expect(resolvedMentions.map(({ namedEntityId }) => namedEntityId)).toEqual([
      "reddit",
      "new-2",
      "new-2",
    ]);
    expect(resolvedMentions[2].canonicalName).toBe("Quest");
    expect(indexedAliases).toEqual([
      "alias:reddit:reddit threads",
      "alias:new-2:quest",
      "alias:new-2:quest nutrition",
      "alias:new-2:quest nutrition",
    ]);
    expect(evaluator.requests).toEqual([]);
  });

  it("asks once about a mention of another kind and gives the text around it", async () => {
    const { storage, evaluator, resolve } = setupTest();
    const claude = {
      id: "claude-person",
      canonicalName: "Claude",
      kind: "person" as const,
    };
    storage.seed(claude, ["claude"]);
    evaluator.choose = () => "claude-person";
    const mention = mentionOf("Claude", { unitId: "claude", kind: "product" });

    const result = await resolve([mention, mention, mentionOf("Reddit")], {
      title: `${CLAUDE_TEXT}${RESEARCH_TEXT} | Facebook`,
    });

    expect(result.resolvedMentions.map((item) => item.namedEntityId)).toEqual([
      "claude-person",
      "claude-person",
      "new-2",
    ]);
    const title = `${CLAUDE_TEXT}${RESEARCH_TEXT}`;
    expect(evaluator.requests).toEqual([
      [
        {
          mention,
          contentContext: {
            contentTitle: `${title.slice(0, 140)}\n...\n${title.slice(-60)}`,
            textAroundMention: CLAUDE_TEXT,
          },
          candidates: [claude],
        },
      ],
    ]);
  });

  it("cuts the text around a mention in a long unit", async () => {
    const { storage, evaluator, resolve } = setupTest();
    storage.seed({ id: "quest", canonicalName: "Quest", kind: "work" }, [
      "quest nutrition",
    ]);
    evaluator.choose = () => "quest";

    await resolve([mentionOf("Quest Nutrition")]);

    const start = post.text.indexOf("Quest Nutrition");
    const from = post.text.slice(start - 600);
    expect(evaluator.requests[0][0].contentContext).toEqual({
      textAroundMention: `...\n${from}`,
    });
  });

  it("follows each answer of the evaluator", async () => {
    const { storage, evaluator, resolve } = setupTest();
    const choices: Record<string, string> = {
      Claude: "create_new",
      Reddit: "skip_ambiguous",
      Amazon: "skip_insufficient_context",
      "Quest Nutrition": "skip_low_confidence",
    };
    for (const { name } of NAMES_IN_POST) {
      storage.seed({ id: name, canonicalName: name, kind: "other" }, [
        name.toLowerCase(),
      ]);
    }
    evaluator.choose = ({ mention }) => choices[mention.mentionText];

    const result = await resolve(
      NAMES_IN_POST.map(({ name, kind }) => mentionOf(name, { kind })),
    );

    expect(result.resolvedMentions).toMatchObject([
      { mentionText: "Claude", namedEntityId: "new-5" },
    ]);
    expect(
      result.skippedMentions.map((item) => [
        item.skipReason,
        item.candidateNamedEntityIds,
      ]),
    ).toEqual([
      ["ambiguous", ["Reddit"]],
      ["insufficient_context", ["Amazon"]],
      ["low_confidence", ["Quest Nutrition"]],
    ]);
    expect(evaluator.requests.map((cases) => cases.length)).toEqual([4]);

    evaluator.choose = () => "not-a-choice";
    await expect(resolve([mentionOf("Reddit")])).rejects.toThrow(
      "Jev returned an invalid named entity resolution",
    );
    evaluator.choose = () => undefined;
    await expect(resolve([mentionOf("Reddit")])).rejects.toThrow(
      "Jev returned no named entity resolution",
    );
  });

  it("asks about at most twelve mentions in one request", async () => {
    const { storage, evaluator, resolve } = setupTest();
    const words = [...new Set(post.text.toLowerCase().match(/[a-z]{6,}/g))];
    const names = words.slice(0, 13);
    storage.seed({ id: "any", canonicalName: "Any", kind: "other" }, names);
    evaluator.choose = () => "any";

    const result = await resolve(names.map((name) => mentionOf(name)));

    expect(result.resolvedMentions).toHaveLength(13);
    expect(evaluator.requests.map((cases) => cases.length)).toEqual([12, 1]);
  });

  it("asks about several entities with the same primary alias", async () => {
    const { storage, evaluator, resolve } = setupTest();
    const twins = ["amazon-1", "amazon-2"].map((id) => ({
      id,
      canonicalName: "Amazon",
      kind: "organization" as const,
    }));
    // Another process adds the entities after the first candidate lookup.
    storage.findCandidatesByAliases = async () => new Map();
    storage.findOrCreateByPrimaryAlias = async () => twins;
    storage.entities = twins;
    evaluator.choose = () => "amazon-2";

    const result = await resolve([mentionOf("Amazon")]);

    expect(result.resolvedMentions[0].namedEntityId).toBe("amazon-2");
    expect(evaluator.requests).toHaveLength(1);
    expect(evaluator.requests[0][0].candidates).toEqual(twins);
  });
});
