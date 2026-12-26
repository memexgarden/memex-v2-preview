import { Effect } from "effect";
import type { BackendStorageModules } from "../../core/types";
import type {
  AutoTagRuleRow,
  AutoTaggingContentEntityRow,
} from "../storage/auto-tagging-storage";
import type { AutoTaggingStorageInterface } from "../storage/types";
import type {
  AutoTagClassificationInput,
  AutoTagClassificationResult,
  AutoTaggingAiServiceInterface,
} from "../types";
import { AutoTaggingLogic } from "./auto-tagging-logic";

export const USER_ID = "user-1";
export const CONTENT_ID = "content-1";

export function rule(
  id: string,
  overrides: Partial<AutoTagRuleRow> = {},
): AutoTagRuleRow {
  return {
    id,
    user_id: USER_ID,
    tag_id: `tag-${id}`,
    tag_name: `Tag ${id}`,
    add_tag_ids: [`tag-${id}`],
    add_tag_names: [`Tag ${id}`],
    text_queries: [],
    ai_prompt: null,
    content_types: [],
    condition_expression: null,
    relevance_rubric: null,
    classification_revision: null,
    relevance_view_id: null,
    relevance_ai_filter_id: null,
    ...overrides,
  };
}

type AiAnswer = Partial<AutoTagClassificationResult[number]>;

/**
 * The Logic with a storage that reads from `rules` and `entity` and records
 * its writes, and an AI service that answers with `answers` by prompt.
 */
export function createAutoTaggingLogicKit(options: {
  rules: AutoTagRuleRow[] | Record<string, AutoTagRuleRow[]>;
  entity?: Partial<AutoTaggingContentEntityRow> | null;
  contentTagIds?: string[];
  answers?: Record<string, AiAnswer | null>;
  repeatAnswers?: boolean;
  aiService?: "none" | "per-user";
}) {
  const calls: Array<[name: string, input: unknown]> = [];
  const classifyInputs: AutoTagClassificationInput[] = [];
  const rulesOf = (userId: string) =>
    Array.isArray(options.rules)
      ? options.rules
      : (options.rules[userId] ?? []);
  const record =
    (name: string) =>
    async (input: unknown): Promise<void> => {
      calls.push([name, input]);
    };
  const storage = {
    getActiveRules: (userId: string) => Effect.succeed(rulesOf(userId)),
    getEnabledRulesByIds: (params: { userId: string; ruleIds: string[] }) =>
      Effect.succeed(
        rulesOf(params.userId).filter((entry) =>
          params.ruleIds.includes(entry.id),
        ),
      ),
    getContentEntityRow: (id: string) =>
      Effect.succeed(
        options.entity === null
          ? null
          : {
              id,
              type: "web",
              metadata: {
                title: "Rust news",
                full_text: "Ownership and borrows",
              },
              ...options.entity,
            },
      ),
    listIndexedChunkRows: () => Effect.succeed([]),
    getContentTagIds: async () => options.contentTagIds ?? [],
    removeTagsFromContentEntity: record("removeTags"),
    upsertRelevanceClassifications: record("upsertClassifications"),
    addTagsToContentEntity: (input: unknown) =>
      Effect.sync(() => {
        calls.push(["addTags", input]);
      }),
  } as unknown as AutoTaggingStorageInterface;
  const aiService: AutoTaggingAiServiceInterface = {
    classifyTags: (input) =>
      Effect.sync(() => {
        classifyInputs.push(input);
        const results = input.tags.flatMap<AutoTagClassificationResult[number]>(
          (tag) => {
            const answer = options.answers?.[tag.prompt];
            return answer === null
              ? []
              : [
                  {
                    taskId: tag.taskId,
                    ruleId: tag.ruleId,
                    shouldApply: false,
                    confidence: -1,
                    reason: "",
                    ...answer,
                  },
                ];
          },
        );
        return options.repeatAnswers ? [...results, ...results] : results;
      }),
  };
  const serviceUserIds: string[] = [];
  const logic = new AutoTaggingLogic({
    storage,
    contentBodies: {
      hydrateBodiesEffect: (metadata: Record<string, unknown>) =>
        Effect.succeed(metadata),
    } as unknown as BackendStorageModules["contentBodies"],
    billingStorage: {} as BackendStorageModules,
    ...(options.aiService === undefined ? { aiService } : {}),
    ...(options.aiService === "per-user"
      ? {
          getAiServiceForUser: (userId: string) => {
            serviceUserIds.push(userId);
            return aiService;
          },
        }
      : {}),
  });
  return {
    logic,
    calls,
    classifyInputs,
    serviceUserIds,
    apply: (ruleIds?: string[]) =>
      logic.applyAutoTagging({
        userId: USER_ID,
        contentEntityId: CONTENT_ID,
        ruleIds,
      }),
  };
}
