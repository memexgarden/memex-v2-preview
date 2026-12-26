/**
 * A client sends a save again when it lost the answer. The hosted save handler
 * runs here in this process on the real backend, because the server of the test
 * stack is self-hosted and charges nothing. The save is a chat, because a web
 * page also needs the answer of a paid content check.
 */
import { randomUUID } from "node:crypto";
import { expect, it, onTestFinished } from "vitest";
import { getContentIdForUrl } from "@app/common/features/core/utils/content/content-entity-utils";
import { withExpectedConsoleCalls } from "@app/common/features/core/utils/expected-console";
import { USAGE_LIST_PRICE_MICROS } from "@app/common/features/usage-pricing/types";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { runFunctionHandler } from "../../core/handlers/handler-effect";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import {
  saveContentEntityFunction,
  saveContentEntityOptions,
} from "./save-content-entity";

const CREDITS = 10_000_000;
const TIMEOUT_MS = 60_000;

async function setup() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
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
  const context = setupDatabaseDeps({ services: createTestBackendServices() });

  const url = `https://chatgpt.com/c/${randomUUID()}`;
  const text = "Feed the starter twice a day. ".repeat(20);
  const tasks: Promise<unknown>[] = [];
  const save = () =>
    runFunctionHandler({
      handler: saveContentEntityFunction as never,
      options: saveContentEntityOptions,
      input: {
        data: {
          type: "chatgpt",
          url,
          external_id: getContentIdForUrl(url),
          title: "Sourdough",
          html: `<html><body><article><h1>Sourdough</h1><p>${text}</p></article></body></html>`,
        },
      },
      deps: {
        ...context,
        userId: user.id,
        backgroundTaskTracker: {
          track: ({ promise }) => void tasks.push(promise),
        },
        request: new Request("https://memex.test/function", { method: "POST" }),
      } as FunctionHandlerDeps,
    });
  /** Sends the save and waits for the work after it. */
  const send = () =>
    withExpectedConsoleCalls({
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
        const reply = await save();
        while (tasks.length) await Promise.allSettled(tasks.splice(0));
        return reply;
      },
    });
  const stored = async () => {
    const { rows } = await backend.db.query(
      `select
         (select count(*)::int from public.user_content_entities
           where user_id = $1) as entries,
         (select (entitlements->>'usageBalancePaygMicros')::float8
            from public.user_profiles where id = $1) as credits`,
      [user.id],
    );
    return rows[0];
  };
  return { send, stored };
}

const SAVED_ONE_TIME = {
  entries: 1,
  credits: CREDITS - USAGE_LIST_PRICE_MICROS.SAVED_PAGE,
};

it(
  "charges a save one time when the client lost the answer and sends it again",
  async () => {
    const { send, stored } = await setup();
    // The server accepts this save. Its answer never arrives.
    await send();
    expect(await stored()).toEqual(SAVED_ONE_TIME);

    expect(await send()).toMatchObject({ isNew: false });

    expect(await stored()).toEqual(SAVED_ONE_TIME);
  },
  TIMEOUT_MS,
);
