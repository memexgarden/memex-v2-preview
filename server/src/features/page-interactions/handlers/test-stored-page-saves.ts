/**
 * The setup of the tests that save a page or its note again. The hosted save
 * handler runs in the process of the test on the real backend, because the
 * server of the test stack is self-hosted and does not judge the pages it gets.
 * Only the web and the AI page check are replaced, and both count their calls.
 *
 * The pages are captures in the seed of the landing library.
 */
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { Effect } from "effect";
import { expect, onTestFinished } from "vitest";
import { withExpectedConsoleCalls } from "@app/common/features/core/utils/expected-console";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { runFunctionHandler } from "../../core/handlers/handler-effect";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend, type TestUser } from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import { WebFetchFailedError } from "../types";
import {
  saveContentEntityFunction,
  saveContentEntityOptions,
} from "./save-content-entity";

export const TIMEOUT_MS = 90_000;
const CREDITS = 10_000_000;
const readCapture = (contentEntityId: string) => {
  const folder = new URL(
    `../../../../database/seed/object-storage/content-bodies/${contentEntityId}/html/`,
    import.meta.url,
  );
  return readFileSync(new URL(readdirSync(folder)[0]!, folder), "utf8");
};
export const PAGE_HTML = readCapture("7154ecde-adbd-5a3b-8c92-4a58d08eb4f3");
/** Another page of the seed, for a browser that shows another text. */
export const OTHER_HTML = readCapture("79ef60ad-b4f4-551d-8397-ec70752188aa");
export const TITLE = "Romanesque art - Wikipedia";
/** The capture has no metadata. With this tag of the page, the copy is shared. */
export const SITE_HTML = PAGE_HTML.replace(
  "</head>",
  `<meta property="og:title" content="${TITLE}"></head>`,
);
export const NOTE_TEXT =
  "The preceding period is known as the Pre-Romanesque period.";

type Site = "online" | "offline" | "forbidden";
type SavedEntity = {
  id: string;
  type: string;
  public_web_scope?: string;
  tag_ids?: string[];
};

export async function setupStoredPageSaves() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
  // Each test has its own address, because public copies belong to everyone.
  const url = `https://en.wikipedia.org/wiki/Romanesque_art?test=${randomUUID()}`;
  const web = {
    site: "online" as Site,
    html: SITE_HTML,
    downloads: 0,
    scrapes: 0,
    checks: 0,
  };
  const services = createTestBackendServices();
  const context = setupDatabaseDeps({
    services: {
      ...services,
      pageInteractions: Object.assign(
        Object.create(
          services.pageInteractions,
        ) as typeof services.pageInteractions,
        {
          fetchPublicUrlResponse: () =>
            Effect.suspend(() => {
              web.downloads += 1;
              if (web.site === "offline") {
                return Effect.fail(
                  new WebFetchFailedError("fetch failed", undefined, "origin", {
                    reasonCode: "transport_error",
                  }),
                );
              }
              const response = new Response(web.html, {
                status: web.site === "forbidden" ? 403 : 200,
                headers: { "content-type": "text/html; charset=utf-8" },
              });
              Object.defineProperty(response, "url", { value: url });
              return Effect.succeed({
                response,
                bytes: new TextEncoder().encode(web.html),
              });
            }),
          fetchFirecrawlWebContentEffect: () =>
            Effect.suspend(() => {
              web.scrapes += 1;
              return Effect.fail(new WebFetchFailedError("No page"));
            }),
          fetchFeedCandidate: () => Effect.fail(new Error("No feed")),
        },
      ),
      typeSafe: {
        hasApiKey: () => true,
        evaluate: ({ questions }: { questions: object }) =>
          Effect.sync(() => {
            web.checks += 1;
            const isComparison = "comparison" in questions;
            return {
              model: "test",
              answers: {
                [isComparison ? "comparison" : "content"]: {
                  type: "choice",
                  choice: isComparison ? "same_page_complete" : "usable",
                },
              },
              usage: { input_tokens: 0, output_tokens: 0 },
            };
          }),
      } as unknown as typeof services.typeSafe,
    },
  });

  const newUser = async () => {
    const user = await backend.createUser();
    const granted = await backend.serviceClient.rpc(
      "memex_patch_user_entitlements",
      {
        p_user_id: user.id,
        p_set_usage_balance_payg_micros: CREDITS,
        p_set_usage_balance_subscription_micros: 0,
      },
    );
    expect(granted.error).toBeNull();
    return user;
  };
  const run = <T>(
    user: TestUser,
    work: (deps: FunctionHandlerDeps) => Promise<unknown>,
  ) =>
    withExpectedConsoleCalls({
      // The follow-up work has no AI provider here.
      expectations: [
        { method: "warn", messageMatches: /./, minCalls: 0 },
        { method: "error", messageMatches: /./, minCalls: 0 },
      ],
      run: async () => {
        const tasks: Promise<unknown>[] = [];
        const answer = await work({
          ...context,
          userId: user.id,
          backgroundTaskTracker: {
            track: ({ promise }) => void tasks.push(promise),
          },
          request: new Request("https://memex.test/function", {
            method: "POST",
          }),
        } as FunctionHandlerDeps);
        while (tasks.length) await Promise.allSettled(tasks.splice(0));
        return answer as T;
      },
    });
  const save = (user: TestUser, input: object) =>
    run<{ entity: SavedEntity; isNew: boolean }>(user, (deps) =>
      runFunctionHandler({
        handler: saveContentEntityFunction as never,
        options: saveContentEntityOptions,
        input: input as never,
        deps,
      }),
    );
  /** The save of an article that a post links to. It accepts a shared page. */
  const saveLinkedArticle = (user: TestUser) =>
    run<{ entity: SavedEntity }>(user, (deps) =>
      deps.pageInteractionsRuntimeWorkflow.saveContentEntity(
        { data: { type: "web", url }, requireSharedWebPage: true },
        deps,
      ),
    );
  const savePage = (user: TestUser, data: object = {}) =>
    save(user, { data: { type: "web", url, ...data } });
  /** A note as the app sends it, with the page that it belongs to. */
  const saveNote = (user: TestUser, pageId: string, page: object = {}) => {
    const id = randomUUID();
    return save(user, {
      data: {
        id,
        type: "annotation",
        text: NOTE_TEXT,
        content: {
          type: "doc",
          content: [
            { type: "paragraph", content: [{ type: "text", text: NOTE_TEXT }] },
          ],
        },
        tag_ids: [],
      },
      relatedContentIds: [pageId],
      unsavedReferences: [
        {
          clientReferenceId: pageId,
          skipFetchHydration: true,
          entity: { id: pageId, type: "web", url, title: TITLE, ...page },
        },
      ],
      skipEnrichmentScheduling: true,
    });
  };
  /** The web calls of the work, as [downloads, scrapes, AI checks]. */
  const callsOf = async <T>(work: () => Promise<T>) => {
    const { downloads, scrapes, checks } = web;
    const result = await work();
    return {
      result,
      calls: [
        web.downloads - downloads,
        web.scrapes - scrapes,
        web.checks - checks,
      ],
    };
  };
  const rows = async (sql: string, values: unknown[]) =>
    (await backend.db.query(sql, values)).rows;
  const library = (user: TestUser) =>
    rows(
      `select entry.content_id, entry.created_at, content.type,
              content.user_id as owner,
              content.metadata->>'public_web_scope' as scope,
              content.metadata->'public_web_detection_evidence' as evidence,
              content.metadata->'html_ref' as html,
              content.metadata->'published_at' as published_at
         from public.user_content_entities entry
         join public.content_entities content on content.id = entry.content_id
        where entry.user_id = $1 and content.type = 'web'
        order by entry.content_id`,
      [user.id],
    );
  const pagesOfNote = async (noteId: string) =>
    (
      await rows(
        `select content.id from public.content_entities_relationships link
           join public.content_entities content
             on content.id in (link.source_id, link.target_id)
          where $1 in (link.source_id, link.target_id)
            and content.type = 'web'`,
        [noteId],
      )
    ).map((row) => row.id);
  const credits = async (user: TestUser) =>
    (
      await rows(
        `select (entitlements->>'usageBalancePaygMicros')::float8 as credits
           from public.user_profiles where id = $1`,
        [user.id],
      )
    )[0].credits;
  /** A copy that only this person has: the site refuses, the browser has it. */
  const savePersonalPage = async (user: TestUser, html = PAGE_HTML) => {
    const { site } = web;
    web.site = "forbidden";
    const saved = await savePage(user, { title: TITLE, html });
    web.site = site;
    return saved;
  };
  /** The save requests that failed, a note before its page. */
  const failedRequests = (user: TestUser) =>
    rows(
      `select id, original_payload->'data'->>'type' as type
         from public.content_processing_requests
        where user_id = $1 and source = 'save-content-entity'
          and overall_status = 'failed' and last_error_stage = 'fetch'
        order by type`,
      [user.id],
    );
  const requestOf = async (requestId: string) =>
    (
      await rows(
        `select fetch_status, content_entity_id,
                (result_payload->'asyncProcessing'->>'forced')::boolean
                  as is_forced
           from public.content_processing_requests where id = $1`,
        [requestId],
      )
    )[0];
  /** What the app sends when the person retries a failed save. */
  const retryRequest = (user: TestUser, processingRequestId: string) =>
    save(user, {
      action: "retryFailedSaveContentProcessingRequest",
      processingRequestId,
    });
  /** The save on the server of the test stack, which is self-hosted. */
  const savePageSelfHosted = async (user: TestUser, html: string) => {
    const saved = await backend.callFunction("save-content-entity", {
      as: user,
      body: { data: { type: "web", url, title: TITLE, html } },
    });
    expect(saved.status).toBe(200);
  };
  /** Loses the stored text of a page, as a lost object in the storage does. */
  const loseStoredText = async (contentEntityId: string) => {
    const changed = await rows(
      `update public.content_entities
          set metadata = jsonb_set(metadata, '{html_ref,path}', '"lost.html"')
        where id = $1 returning id`,
      [contentEntityId],
    );
    expect(changed).toHaveLength(1);
  };
  return {
    web,
    url,
    newUser,
    failedRequests,
    requestOf,
    retryRequest,
    savePage,
    savePageSelfHosted,
    saveLinkedArticle,
    loseStoredText,
    savePersonalPage,
    saveNote,
    callsOf,
    library,
    pagesOfNote,
    credits,
  };
}

/** No download, no scrape and no AI check. */
export const NO_CALLS = [0, 0, 0];
