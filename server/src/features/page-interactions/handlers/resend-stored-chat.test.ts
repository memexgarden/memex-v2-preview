/**
 * A client that gets no answer sends its save again. The hosted save handler
 * runs here in this process on the real backend, because the server of the
 * test stack is self-hosted and charges nothing.
 */
import { randomUUID } from "node:crypto";
import { beforeAll, expect, it } from "vitest";
import { getContentIdForUrl } from "@app/common/features/core/utils/content/content-entity-utils";
import { withExpectedConsoleCalls } from "@app/common/features/core/utils/expected-console";
import { SAVE_INSUFFICIENT_CREDITS_ERROR_CODE } from "@app/common/features/entitlements/types";
import { USAGE_LIST_PRICE_MICROS } from "@app/common/features/usage-pricing/types";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { runFunctionHandler } from "../../core/handlers/handler-effect";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import {
  createTestBackend,
  type TestBackend,
  type TestUser,
} from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import {
  saveContentEntityFunction,
  saveContentEntityOptions,
} from "./save-content-entity";

const PRICE = USAGE_LIST_PRICE_MICROS.SAVED_PAGE;
const REFUSED = { errorCode: SAVE_INSUFFICIENT_CREDITS_ERROR_CODE };
const TEXT = "Feed the starter twice a day. ".repeat(20);
const HTML = `<html><body><article><h1>Sourdough</h1><p>${TEXT}</p></article></body></html>`;

let backend: TestBackend;

beforeAll(async () => {
  backend = await createTestBackend();
  pointBackendCodeAtNamespace(backend);
  return () => backend.close();
});

async function createUserWithCredits(credits: number) {
  const user = await backend.createUser();
  const granted = await backend.serviceClient.rpc(
    "memex_patch_user_entitlements",
    {
      p_user_id: user.id,
      p_set_usage_balance_payg_micros: credits,
      p_set_usage_balance_subscription_micros: 0,
    },
  );
  expect(granted.error).toBeNull();
  return user;
}

function save(user: TestUser, data: Record<string, unknown>) {
  const tasks: Promise<unknown>[] = [];
  return withExpectedConsoleCalls({
    // This test has no AI provider for the enrichment after the save.
    expectations: [
      {
        method: "warn",
        messageIncludes: "enrich-content invocation failed",
        minCalls: 0,
      },
      {
        method: "error",
        messageMatches:
          /Failed to (summarize text for indexing|generate default summary)/,
        minCalls: 0,
      },
    ],
    run: async () => {
      try {
        return (await runFunctionHandler({
          handler: saveContentEntityFunction as never,
          options: saveContentEntityOptions,
          input: { data },
          deps: {
            ...setupDatabaseDeps({ services: createTestBackendServices() }),
            userId: user.id,
            backgroundTaskTracker: {
              track: ({ promise }) => void tasks.push(promise),
            },
            request: new Request("https://memex.test/function", {
              method: "POST",
            }),
          } as FunctionHandlerDeps,
        })) as { isNew: boolean; entity: { id: string } };
      } finally {
        while (tasks.length) await Promise.allSettled(tasks.splice(0));
      }
    },
  });
}

async function readAccount(user: TestUser) {
  const { rows } = await backend.db.query(
    `select
       (select count(*)::int from public.user_content_entities
         where user_id = $1) as entries,
       (select (entitlements->>'usageBalancePaygMicros')::float8
          from public.user_profiles where id = $1) as credits`,
    [user.id],
  );
  return rows[0];
}

function createChat(type: "chatgpt" | "claude") {
  const url =
    type === "chatgpt"
      ? `https://chatgpt.com/c/${randomUUID()}`
      : `https://claude.ai/chat/${randomUUID()}`;
  const external_id = getContentIdForUrl(url);
  return { type, url, external_id, title: "Sourdough", html: HTML };
}

it.each(["chatgpt", "claude"] as const)(
  "saves a stored %s chat again after the last credits are spent",
  { timeout: 60_000 },
  async (type) => {
    const user = await createUserWithCredits(PRICE);
    const chat = createChat(type);

    const first = await save(user, chat);
    expect(await readAccount(user)).toEqual({ entries: 1, credits: 0 });
    const second = await save(user, chat);

    expect(second).toMatchObject({
      isNew: false,
      entity: { id: first.entity.id },
    });
    expect(await readAccount(user)).toEqual({ entries: 1, credits: 0 });
  },
);

it(
  "stores nothing for a new chat without credits and ends its request",
  { timeout: 60_000 },
  async () => {
    const user = await createUserWithCredits(0);
    const chat = createChat("chatgpt");

    await expect(save(user, chat)).rejects.toMatchObject(REFUSED);

    expect(await readAccount(user)).toEqual({ entries: 0, credits: 0 });
    const stored = await backend.db.query(
      "select id from public.content_entities where external_id = $1",
      [chat.external_id],
    );
    expect(stored.rows).toEqual([]);
    const requests = await backend.db.query(
      `select fetch_status, last_error_stage
         from public.content_processing_requests where user_id = $1`,
      [user.id],
    );
    expect(requests.rows).toEqual([
      { fetch_status: "failed", last_error_stage: "fetch" },
    ]);
  },
);

it(
  "refuses a chat that only another person has stored",
  { timeout: 60_000 },
  async () => {
    const chat = createChat("chatgpt");
    await save(await createUserWithCredits(PRICE), chat);
    const user = await createUserWithCredits(0);

    await expect(save(user, chat)).rejects.toMatchObject(REFUSED);

    expect(await readAccount(user)).toEqual({ entries: 0, credits: 0 });
  },
);

it(
  "charges a stored chat again after the person removed it",
  { timeout: 60_000 },
  async () => {
    const user = await createUserWithCredits(PRICE);
    const chat = createChat("chatgpt");
    await save(user, chat);
    await backend.db.query(
      "delete from public.user_content_entities where user_id = $1",
      [user.id],
    );

    await expect(save(user, chat)).rejects.toMatchObject(REFUSED);
  },
);
