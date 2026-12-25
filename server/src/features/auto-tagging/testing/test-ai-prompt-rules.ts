/**
 * Test doubles and setup for the tests of AI prompt rules: the provider runtime
 * and Sentry Services are the only doubles; everything else is the real
 * backend code, run in process against a test namespace.
 */
import { Effect } from "effect";
import { randomUUID } from "node:crypto";
import { MemexClient } from "memex-sdk";
import type { AutoTaggingConditionExpression } from "@app/common/features/auto-tagging/types";
import type {
  AiExecutionEvent,
  AiExecutionStartRequest,
} from "@app/common/features/ai-runtime/types";
import { ProviderRuntimeService } from "@app/common/features/ai-runtime/services/provider-runtime-service";
import type {
  BackendSentryCaptureOptions,
  BackendSentryServiceInterface,
} from "../../error-handling/types";
import { setupDatabaseDeps } from "~/features/core/live/setup-deps";
import type { FunctionHandlerDeps } from "~/features/core/handlers/types";
import { createTestBackendServices } from "~/features/core/tests/test-services";
import { TestAutoTaggingBackfillRunnerService } from "../services/test-auto-tagging-backfill-runner-service";
import type { TestBackend, TestUser } from "../../core/tests/api";

export type ClassificationTask = {
  taskId: string;
  ruleId: string;
  tagName: string;
  prompt: string;
  contentContext: string;
};

export type ProviderAnswer =
  | { type: "results"; results: { confidence: number; reason: string }[] }
  | { type: "error"; code: "provider_unavailable"; message: string };

/**
 * Stands in for the provider runtime service. Each execution is answered by
 * `answer`, from the tasks the request carries.
 */
export class ScriptedProviderRuntimeService extends ProviderRuntimeService {
  readonly requests: AiExecutionStartRequest[] = [];

  constructor(
    private readonly answer: (tasks: ClassificationTask[]) => ProviderAnswer,
  ) {
    super({});
  }

  tasks(): ClassificationTask[] {
    return this.requests.flatMap((request) => {
      const input = request.input as { type: "text"; text: string };
      const parsed = JSON.parse(input.text) as {
        tags: ClassificationTask[];
      };
      return parsed.tags;
    });
  }

  async listConnectionsForUser() {
    return [];
  }

  async executeTaskForUser(params: {
    userId: string;
    request: AiExecutionStartRequest;
  }): Promise<AsyncIterable<AiExecutionEvent>> {
    this.requests.push(params.request);
    const input = params.request.input as { type: "text"; text: string };
    const { tags } = JSON.parse(input.text) as {
      tags: ClassificationTask[];
    };
    const answer = this.answer(tags);
    const executionId = params.request.executionId;
    const base = {
      version: 1 as const,
      id: randomUUID(),
      executionId,
      sequence: 1,
      occurredAt: new Date().toISOString(),
      provider: "codex" as const,
    };
    const event: AiExecutionEvent =
      answer.type === "error"
        ? {
            ...base,
            type: "error",
            error: {
              code: answer.code,
              message: answer.message,
              retryable: true,
            },
          }
        : {
            ...base,
            type: "completed",
            result: {
              version: 1,
              executionId,
              status: "completed",
              output: {
                type: "structured",
                value: { results: answer.results },
              },
              citations: [],
              artifacts: [],
              stateChanges: {},
            },
          };
    return {
      async *[Symbol.asyncIterator]() {
        yield event;
      },
    };
  }
}

class RecordingSentryService implements BackendSentryServiceInterface {
  readonly captured: {
    error: unknown;
    options: BackendSentryCaptureOptions;
  }[] = [];

  captureException(error: unknown, options: BackendSentryCaptureOptions) {
    this.captured.push({ error, options });
  }

  captureExceptionAndFlush(
    error: unknown,
    options: BackendSentryCaptureOptions,
  ) {
    return Effect.sync(() => {
      this.captureException(error, options);
      return true;
    });
  }
}

/**
 * In-process backend code reads its routing and keys from the env; point it
 * at the namespace, never at the developer stack from server/.env*.
 */
export function pointBackendCodeAtNamespace(backend: TestBackend): void {
  const { stack } = backend;
  Object.assign(process.env, {
    MEMEX_FUNCTIONS_TEST_MODE: "true",
    MEMEX_API_URL: stack.apiUrl,
    MEMEX_PUBLIC_ORIGIN: stack.baseUrl,
    MEMEX_PUBLIC_API_URL: stack.baseUrl,
    // Only the locks of a save read it. Search would switch to MEMEX_DIRECT_DATABASE_URL.
    BACKGROUND_WORKER_DATABASE_URL: stack.databaseUrl,
    MEMEX_SERVICE_ROLE_KEY: stack.serviceRoleKey,
    MEMEX_STORAGE_KEY: stack.serviceRoleKey,
    QDRANT_URL: stack.qdrantUrl,
    QDRANT_API_KEY: stack.qdrantApiKey,
    QDRANT_COLLECTION: stack.qdrantCollection,
  });
}

export function createAiPromptRulesKit(backend: TestBackend) {
  function inProcessDeps(params: {
    user: TestUser;
    providerRuntime: ScriptedProviderRuntimeService;
    fetch?: typeof globalThis.fetch;
  }) {
    const sentry = new RecordingSentryService();
    const backfillRunner = new TestAutoTaggingBackfillRunnerService();
    const context = setupDatabaseDeps({
      services: {
        ...createTestBackendServices({
          overrides: { autoTaggingBackfillRunner: backfillRunner },
        }),
        providerRuntime: params.providerRuntime,
        backendSentry: sentry,
      },
      fetch: params.fetch,
    });
    const deps: FunctionHandlerDeps = {
      ...context,
      request: new Request(backend.stack.apiUrl),
      userId: params.user.id,
      getApiUrl: () => backend.stack.apiUrl,
    };
    return { deps, sentry, backfillRunner };
  }

  async function savePage(user: TestUser, url: string): Promise<string> {
    const client = new MemexClient({
      baseUrl: `${backend.stack.baseUrl}/api`,
      bearerToken: user.accessToken,
    });
    const saved = await client.saveContentByUrl({ url });
    const contentEntityId = saved.entity.id;
    await backend.waitFor(
      async () => {
        const { rows } = await backend.db.query(
          `select 1 from public.content_processing_requests
                      where user_id = $1 and content_entity_id = $2
                        and overall_status in ('completed', 'failed')`,
          [user.id, contentEntityId],
        );
        return rows.length > 0;
      },
      { description: `the save pipeline for ${url}`, timeoutMs: 240_000 },
    );
    return contentEntityId;
  }

  /** Adds a page that is already fetched, so that no save pipeline runs. */
  async function addPage(user: TestUser, title: string): Promise<string> {
    const { rows } = await backend.db.query<{ id: string }>(
      `with page as (
         insert into public.content_entities (type, external_id, lifecycle_status, metadata)
         values ('web', $1, 'enrichment-done', $2::jsonb) returning id
       )
       insert into public.user_content_entities (user_id, content_id, content_type)
       select $3, id, 'web' from page
       returning content_id as id`,
      [
        `https://en.wikipedia.org/wiki/${title}?test=${randomUUID()}`,
        JSON.stringify({ title, description: `${title} is a bread.` }),
        user.id,
      ],
    );
    return rows[0]!.id;
  }

  async function pageTitle(contentEntityId: string): Promise<string> {
    const { rows } = await backend.db.query<{ title: string }>(
      `select metadata->>'title' as title from public.content_entities
              where id = $1`,
      [contentEntityId],
    );
    const title = rows[0]?.title?.trim();
    if (!title) throw new Error(`Saved page ${contentEntityId} has no title`);
    return title;
  }

  async function createTag(user: TestUser, name: string): Promise<string> {
    const id = randomUUID();
    const { error } = await user.client
      .from("user_tags")
      .insert({ id, user_id: user.id, type: "tag", name });
    if (error) throw error;
    return id;
  }

  async function createRule(
    user: TestUser,
    data: {
      add_tag_ids: string[];
      ai_prompt?: string;
      condition_expression?: AutoTaggingConditionExpression;
    },
  ): Promise<string> {
    const result = await backend.callFunction<{ ruleId?: string }>(
      "create-auto-tagging-rule",
      { as: user, body: { data: { ...data, enabled: true } } },
    );
    if (result.status !== 200 || !result.body.ruleId) {
      throw new Error(
        `create-auto-tagging-rule failed with ${result.status}: ${JSON.stringify(result.body).slice(0, 300)}`,
      );
    }
    return result.body.ruleId;
  }

  async function contentTags(user: TestUser, contentEntityId: string) {
    const { rows } = await backend.db.query<{
      tag_id: string;
      confidence: number | null;
      reason: string | null;
    }>(
      `select tag_id, confidence, reason
               from public.user_content_entity_tags
              where user_id = $1 and content_entity_id = $2
              order by tag_id`,
      [user.id, contentEntityId],
    );
    return rows;
  }

  async function backfillRows(user: TestUser) {
    const { rows } = await backend.db.query<{
      id: string;
      content_entity_id: string;
      overall_status: string;
      auto_tagging_status: string;
      auto_tagging_attempts: number;
      auto_tagging_error: string | null;
      last_error_stage: string | null;
      last_error_message: string | null;
    }>(
      `select id, content_entity_id, overall_status, auto_tagging_status,
                    auto_tagging_attempts, auto_tagging_error, last_error_stage, last_error_message
               from public.content_processing_requests
              where user_id = $1 and source = 'auto-tagging-backfill'
              order by content_entity_id`,
      [user.id],
    );
    return rows;
  }

  return {
    inProcessDeps,
    savePage,
    addPage,
    pageTitle,
    createTag,
    createRule,
    contentTags,
    backfillRows,
  };
}
