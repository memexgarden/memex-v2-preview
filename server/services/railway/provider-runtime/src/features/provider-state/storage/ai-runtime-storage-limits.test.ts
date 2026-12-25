import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import type {
  AiExecution,
  AiExecutionRequest,
  AiExecutionResult,
  AiExecutionSessionBinding,
} from "../../core/types";
import {
  connectionRow,
  createRecordedDatabase,
  eventRow,
  testEncryption,
} from "../utils/test-recorded-database";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import { AiRuntimeStorage } from "./ai-runtime-storage";

const { request } = JSON.parse(
  readFileSync(
    new URL(
      "../../provider-execution/utils/__fixtures__/citation-repair-capture.json",
      import.meta.url,
    ),
    "utf8",
  ),
) as { request: AiExecutionRequest };
const threadId = String(request.metadata?.memexThreadId);

function setup(...answers: Parameters<typeof createRecordedDatabase>[0]) {
  const database = createRecordedDatabase(answers);
  return {
    ...database,
    storage: new AiRuntimeStorage({
      db: database.db,
      encryption: testEncryption,
    }),
  };
}

it("reads the next page of events after the last sequence, also with gaps", async () => {
  const { storage, requests } = setup(
    { data: [eventRow({ sequence: 6 }), eventRow({ sequence: 9 })] },
    { data: [] },
  );
  await runRuntimeEffect(storage.listEvents("user-1", "execution-1", 4));
  expect(requests.map((entry) => /sequence=([^&]*)/.exec(entry)?.[1])).toEqual([
    "gt.4",
    "gt.9",
  ]);
});

it("reports a refresh claim that another replica holds", async () => {
  const { storage } = setup({ data: [{ claimed: false }] });
  await expect(
    runRuntimeEffect(
      storage.claimSubscriptionRefresh({
        userId: "user-1",
        connectionId: "connection-1",
        claimToken: "claim-1",
      }),
    ),
  ).resolves.toMatchObject({ claimed: false });
});

it("does not reuse an API key connection for a ChatGPT login", async () => {
  const claims = { "https://api.openai.com/auth": { chatgpt_account_id: "a" } };
  const token = `h.${Buffer.from(JSON.stringify({ sub: "subject-1", ...claims })).toString("base64url")}.s`;
  const { storage, requests } = setup(
    {
      data: [
        connectionRow({
          auth_mode: "api_key",
          provider_account_id: "subject-1",
        }),
      ],
    },
    { data: connectionRow({ id: "connection-2" }) },
  );
  const connection = await runRuntimeEffect(
    storage.connectCodexSubscription({
      userId: "user-1",
      displayName: "ChatGPT",
      credential: JSON.stringify({ tokens: { id_token: token } }),
      capabilities: { provider: "codex" } as never,
    }),
  );
  expect(connection.id).toBe("connection-2");
  expect(requests).toHaveLength(2);
});

/** Saves the final answer of a run in a thread that the user owns. */
async function saveAnswer(params: {
  events?: ReturnType<typeof eventRow>[];
  roots?: Record<string, unknown>[];
}) {
  const { storage, bodies, requests } = setup(
    { table: "ai_runtime_sessions", data: [{ id: "session-1" }] },
    { table: "ai_runtime_events", data: params.events ?? [] },
    { table: "ai_runtime_events", data: [] },
    { table: "rpc/persist_ai_runtime_chat_messages", data: true },
    { table: "content_entities", data: [{ id: threadId }] },
    { table: "content_entities", data: params.roots ?? [] },
    { table: "user_content_entities", data: [] },
    { table: "shared_resources", data: [] },
    { table: "content_entities_relationships", data: null },
    // The user's own selectors, then the thread.
    { table: "content_entities", data: [] },
    { table: "user_content_entities", data: [] },
    { table: "content_entities", data: [{ metadata: {} }] },
    { table: "ai_runtime_executions", data: [] },
    { table: "rpc/persist_ai_runtime_chat_state", data: true },
  );
  await runRuntimeEffect(
    storage.persistChatExecution({
      execution: {
        id: request.executionId,
        userId: request.userId,
        provider: "codex",
        taskKind: "chat",
        request,
        createdAt: "2026-12-08T09:00:00.000Z",
      } as AiExecution,
      session: {
        id: "session-1",
        memexThreadId: threadId,
      } as AiExecutionSessionBinding,
      assistantText: "Accepted.",
      result: {
        version: 1,
        executionId: request.executionId,
        status: "completed",
        output: { type: "text", text: "Accepted." },
        citations: [],
        artifacts: [],
      } as unknown as AiExecutionResult,
      committedStateGeneration: 3,
      persistencePhase: "final",
    }),
  );
  const body = (name: string) =>
    bodies[requests.findIndex((entry) => entry.includes(name))];
  return { body, requests };
}

it("saves the completion of a run once, also when its event is already stored", async () => {
  const completions = async (events: ReturnType<typeof eventRow>[]) => {
    const { body } = await saveAnswer({ events });
    const { p_messages: messages } = body(
      "persist_ai_runtime_chat_messages",
    ) as { p_messages: { id: string }[] };
    return messages.length;
  };
  const stored = eventRow({
    execution_id: request.executionId,
    event_type: "completed",
    payload: { result: { status: "completed", citations: [], artifacts: [] } },
  });
  expect(await completions([stored])).toBe(await completions([]));
});

it("links pages but not the selectors or annotations in them", async () => {
  const linked = async (type: string) => {
    const [root] = request.sourcePackets;
    const { requests } = await saveAnswer({
      roots: [
        {
          id: root.metadata?.rootContentEntityId,
          user_id: request.userId,
          type,
        },
      ],
    });
    return requests.some((entry) =>
      entry.startsWith("POST content_entities_relationships"),
    );
  };
  expect(await linked("website")).toBe(true);
  expect(await linked("selector")).toBe(false);
  expect(await linked("annotation")).toBe(false);
});
