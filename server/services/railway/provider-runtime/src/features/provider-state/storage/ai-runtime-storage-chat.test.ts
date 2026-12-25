import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  AiExecution,
  AiExecutionRequest,
  AiExecutionResult,
  AiExecutionSessionBinding,
} from "../../core/types";
import {
  createRecordedDatabase,
  eventRow,
  testEncryption,
} from "../utils/test-recorded-database";
import { AiRuntimeStorage } from "./ai-runtime-storage";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";

// A real chat request about one page, and an answer that cites the page.
const capture = JSON.parse(
  readFileSync(
    new URL(
      "../../provider-execution/utils/__fixtures__/citation-repair-capture.json",
      import.meta.url,
    ),
    "utf8",
  ),
) as { request: AiExecutionRequest };
const { request } = capture;
const threadId = String(request.metadata?.memexThreadId);
const source = request.sourcePackets[0];
const rootId = String(source.metadata?.rootContentEntityId);

const execution = {
  id: request.executionId,
  userId: request.userId,
  connectionId: request.connectionId,
  provider: "codex",
  taskKind: "chat",
  request,
  createdAt: "2026-12-08T09:00:00.000Z",
} as AiExecution;
const session = {
  id: "session-1",
  memexThreadId: threadId,
  conversationRevision: 1,
  runtimeVersion: "runtime-1",
  adapterVersion: "adapter-1",
} as AiExecutionSessionBinding;
const result = {
  version: 1,
  executionId: execution.id,
  status: "completed",
  output: { type: "text", text: "Accepted." },
  citations: [
    {
      id: "citation-1",
      sourceId: source.id,
      metadata: { ...source.metadata, contentEntityId: source.contentEntityId },
    },
  ],
  artifacts: [],
} as unknown as AiExecutionResult;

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

const openSession = { data: [{ id: "session-1" }] };
const storedEvents = [
  {
    data: [
      eventRow({
        execution_id: execution.id,
        sequence: 1,
        event_type: "tool_call_started",
        payload: { toolCall: { id: "tool-1", name: "search", arguments: {} } },
      }),
      eventRow({
        id: "event-2",
        execution_id: execution.id,
        sequence: 2,
        event_type: "error",
        payload: {
          error: { code: "cancelled", message: "Stopped", retryable: false },
        },
      }),
    ],
  },
  { data: [] },
];
const thread = {
  data: [
    {
      metadata: { title: "HTTP 202", agent_state: { revision: 4, kept: true } },
      created_at: "2026-12-07T00:00:00.000Z",
    },
  ],
};

interface StoredMessages {
  p_messages: {
    id: string;
    type: string;
    createdAt: string;
    content: {
      parts: { type: string }[];
      metadata: { memex: Record<string, unknown> };
    };
  }[];
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-22T10:00:00Z") });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("AiRuntimeStorage chat persistence", () => {
  it("saves the thread state before the messages when a run starts", async () => {
    const { storage, requests, bodies } = setup(
      openSession,
      { data: [] },
      { data: [] },
      { data: true },
      { data: [] },
      { data: true },
    );
    await runRuntimeEffect(
      storage.persistChatExecution({
        execution,
        session,
        assistantText: "",
        committedStateGeneration: 2,
        persistencePhase: "initial",
      }),
    );
    expect(requests).toMatchInlineSnapshot(`
      [
        "GET ai_runtime_sessions?select=id&id=eq.session-1&user_id=eq.7f762a88-88b2-443a-8e35-ec70faf3d39c&memex_thread_id=eq.20581c5e-2325-4273-9cc1-b65736f03ba7&status=neq.closed",
        "GET content_entities?select=metadata,created_at&id=eq.20581c5e-2325-4273-9cc1-b65736f03ba7&user_id=eq.7f762a88-88b2-443a-8e35-ec70faf3d39c&type=eq.chatThread",
        "GET ai_runtime_executions?select=id&session_id=eq.session-1&id=neq.3bc0bac7-ff27-421b-8e87-7e9e81bcaa25&created_at=gt.2026-12-08T09:00:00.000Z&limit=1",
        "POST rpc/persist_ai_runtime_chat_state",
        "GET ai_runtime_events?select=*&execution_id=eq.3bc0bac7-ff27-421b-8e87-7e9e81bcaa25&user_id=eq.7f762a88-88b2-443a-8e35-ec70faf3d39c&sequence=gt.0&order=sequence.asc&limit=500 (has signal)",
        "POST rpc/persist_ai_runtime_chat_messages",
      ]
    `);
    expect(bodies[3]).toMatchInlineSnapshot(`
      {
        "p_created_at": "2026-12-22T10:00:00.000Z",
        "p_delete_execution": false,
        "p_execution_id": "3bc0bac7-ff27-421b-8e87-7e9e81bcaa25",
        "p_execution_state": null,
        "p_expected_revision": 0,
        "p_idempotency_key": "provider-runtime:3bc0bac7-ff27-421b-8e87-7e9e81bcaa25:initial",
        "p_metadata": {
          "agent_state": {
            "provider_runtime": {
              "adapter_version": "adapter-1",
              "connection_id": "6355afcd-9a8f-4c6b-b346-57ce4c2a7f36",
              "conversation_revision": 1,
              "provider": "codex",
              "runtime_version": "runtime-1",
              "session_binding_id": "session-1",
              "state_generation": 2,
            },
          },
          "title": "Summarize the key ideas of this page in a clear and concise bullet list.",
        },
        "p_session_id": "session-1",
        "p_thread_id": "20581c5e-2325-4273-9cc1-b65736f03ba7",
        "p_user_id": "7f762a88-88b2-443a-8e35-ec70faf3d39c",
      }
    `);
    expect(bodies[5]).toMatchInlineSnapshot(`
      {
        "p_execution_id": "3bc0bac7-ff27-421b-8e87-7e9e81bcaa25",
        "p_messages": [
          {
            "content": {
              "format": 2,
              "metadata": {
                "memex": {
                  "agent_run_id": "3bc0bac7-ff27-421b-8e87-7e9e81bcaa25",
                  "llm_message": {
                    "content": "Summarize the key ideas of this page in a clear and concise bullet list.",
                    "role": "user",
                  },
                  "reference_content_entity_ids": [
                    "ad526a1c-ee74-5d56-919f-b321e4b692b5",
                  ],
                  "visibility": "conversation",
                },
              },
              "parts": [
                {
                  "text": "Summarize the key ideas of this page in a clear and concise bullet list.",
                  "type": "text",
                },
              ],
            },
            "createdAt": "2026-12-08T09:00:00.000Z",
            "id": "3bc0bac7-ff27-421b-8e87-7e9e81bcaa25:user",
            "resourceId": "7f762a88-88b2-443a-8e35-ec70faf3d39c",
            "role": "user",
            "threadId": "20581c5e-2325-4273-9cc1-b65736f03ba7",
            "type": "text",
          },
        ],
        "p_session_id": "session-1",
        "p_thread_id": "20581c5e-2325-4273-9cc1-b65736f03ba7",
        "p_user_id": "7f762a88-88b2-443a-8e35-ec70faf3d39c",
      }
    `);
  });

  // The reads that authorize references run at the same time.
  const referenceReads = (owned: string[], shares: unknown[]) => [
    {
      table: "content_entities",
      data: [{ id: rootId, user_id: "other", type: "page" }],
    },
    {
      table: "user_content_entities",
      data: owned.map((id) => ({ content_id: id })),
    },
    { table: "shared_resources", data: shares },
  ];
  const isReferenceRead = (entry: string) =>
    /^GET (user_content_entities|shared_|content_entities\?.*id=in)/.test(
      entry,
    );

  it("saves the answer and its references before the thread state when a run ends", async () => {
    const { storage, requests, bodies } = setup(
      openSession,
      ...storedEvents,
      { data: true },
      { table: "content_entities", data: [{ id: threadId }] },
      ...referenceReads([rootId], []),
      { data: null },
      {
        table: "content_entities",
        data: [{ id: "selector-1" }, { id: "selector-2" }],
      },
      {
        table: "user_content_entities",
        data: [{ content_id: "selector-1" }],
      },
      { data: null },
      { ...thread, table: "content_entities" },
      { data: [] },
      { data: true },
    );
    await runRuntimeEffect(
      storage.persistChatExecution({
        execution,
        session,
        assistantText: "Accepted.",
        reasoningText: "Checked the page.",
        result,
        committedStateGeneration: 3,
        nativeSessionId: "native-1",
        persistencePhase: "final",
        sourceEffects: {
          contentEntityIds: [rootId, "selector-1", "selector-2"],
        },
      }),
    );
    expect(
      requests
        .filter((entry) => !isReferenceRead(entry))
        .map((entry) => entry.split("&")[0]),
    ).toMatchInlineSnapshot(`
      [
        "GET ai_runtime_sessions?select=id",
        "GET ai_runtime_events?select=*",
        "GET ai_runtime_events?select=*",
        "POST rpc/persist_ai_runtime_chat_messages",
        "GET content_entities?select=id",
        "POST content_entities_relationships?on_conflict=source_id,target_id,relationship_type",
        "POST content_entities_relationships?on_conflict=source_id,target_id,relationship_type",
        "GET content_entities?select=metadata,created_at",
        "GET ai_runtime_executions?select=id",
        "POST rpc/persist_ai_runtime_chat_state",
      ]
    `);
    expect(requests.filter(isReferenceRead).toSorted()).toMatchInlineSnapshot(`
      [
        "GET content_entities?select=id&type=eq.selector&id=in.(ad526a1c-ee74-5d56-919f-b321e4b692b5,selector-1,selector-2)",
        "GET content_entities?select=id,user_id,type&id=in.(ad526a1c-ee74-5d56-919f-b321e4b692b5,selector-1,selector-2)",
        "GET shared_resources?select=id,resource_id,owner_user_id,access_mode&resource_type=eq.library_entry&resource_id=in.(ad526a1c-ee74-5d56-919f-b321e4b692b5,selector-1,selector-2)",
        "GET user_content_entities?select=content_id&user_id=eq.7f762a88-88b2-443a-8e35-ec70faf3d39c&content_id=in.(ad526a1c-ee74-5d56-919f-b321e4b692b5,selector-1,selector-2)",
        "GET user_content_entities?select=content_id&user_id=eq.7f762a88-88b2-443a-8e35-ec70faf3d39c&content_id=in.(ad526a1c-ee74-5d56-919f-b321e4b692b5,selector-1,selector-2)",
      ]
    `);
    const { p_messages: messages } = bodies[3] as StoredMessages;
    expect(
      messages.map(({ id, type, createdAt, content }) => ({
        id: id.replaceAll(execution.id, "run"),
        type,
        createdAt,
        parts: content.parts.map((part) => part.type).join(),
        visibility: content.metadata.memex.visibility,
      })),
    ).toMatchInlineSnapshot(`
      [
        {
          "createdAt": "2026-12-08T09:00:00.000Z",
          "id": "run:user",
          "parts": "text",
          "type": "text",
          "visibility": "conversation",
        },
        {
          "createdAt": "2026-12-01T00:00:00.000Z",
          "id": "run:run:event:1",
          "parts": "text,data-agent-event",
          "type": "tool-call",
          "visibility": "internal",
        },
        {
          "createdAt": "2026-12-01T00:00:00.000Z",
          "id": "run:run:event:2",
          "parts": "text,data-agent-event",
          "type": "text",
          "visibility": "internal",
        },
        {
          "createdAt": "2026-12-22T10:00:00.000Z",
          "id": "run:run:event:3",
          "parts": "text,data-agent-event",
          "type": "signal",
          "visibility": "internal",
        },
        {
          "createdAt": "2026-12-08T09:00:00.001Z",
          "id": "run:assistant",
          "parts": "reasoning,text",
          "type": "text",
          "visibility": "conversation",
        },
      ]
    `);
    expect(
      messages.at(-1)?.content.metadata.memex.reference_content_entity_ids,
    ).toEqual([rootId]);
    expect(messages.at(-1)?.content.metadata.memex.editor_content).toBeTruthy();
    expect(bodies.filter(Array.isArray)).toMatchInlineSnapshot(`
      [
        [
          {
            "relationship_type": "reference",
            "source_id": "20581c5e-2325-4273-9cc1-b65736f03ba7",
            "target_id": "ad526a1c-ee74-5d56-919f-b321e4b692b5",
          },
        ],
        [
          {
            "relationship_type": "selector",
            "source_id": "20581c5e-2325-4273-9cc1-b65736f03ba7",
            "target_id": "selector-1",
          },
        ],
      ]
    `);
    expect(bodies.at(-1)).toMatchObject({
      p_expected_revision: 4,
      p_created_at: "2026-12-07T00:00:00.000Z",
      p_idempotency_key: `provider-runtime:${execution.id}:final`,
      p_metadata: {
        title: "HTTP 202",
        agent_state: {
          revision: 4,
          kept: true,
          provider_runtime: { native_session_id: "native-1" },
        },
      },
    });
  });

  it("links a page that another user shared only while the grant is active", async () => {
    const share = {
      id: "share-1",
      resource_id: rootId,
      owner_user_id: "other",
      access_mode: "restricted",
    };
    const links = async (grants: unknown[]) => {
      const { storage, bodies } = setup(
        openSession,
        { data: [] },
        { data: true },
        { table: "content_entities", data: [{ id: threadId }] },
        ...referenceReads([], [share]),
        { table: "shared_resource_grants", data: grants },
        { table: "content_entities_relationships", data: null },
        { table: "content_entities", data: [] },
        { table: "user_content_entities", data: [] },
        { ...thread, table: "content_entities" },
        { data: [] },
        { data: true },
      );
      await runRuntimeEffect(
        storage.persistChatExecution({
          execution,
          session,
          assistantText: "",
          committedStateGeneration: 3,
          persistencePhase: "final",
        }),
      );
      return bodies.filter(Array.isArray).flat();
    };
    await expect(links([{ shared_resource_id: "share-1" }])).resolves.toEqual([
      {
        source_id: threadId,
        target_id: rootId,
        relationship_type: "reference",
      },
    ]);
    await expect(links([])).resolves.toEqual([]);
  });

  it("does not save a run that has no open chat session", async () => {
    const params = {
      session,
      assistantText: "",
      committedStateGeneration: 2,
      persistencePhase: "final" as const,
    };
    const closed = setup({ data: [] });
    await runRuntimeEffect(
      closed.storage.persistChatExecution({ ...params, execution }),
    );
    expect(closed.requests).toMatchInlineSnapshot(`
      [
        "GET ai_runtime_sessions?select=id&id=eq.session-1&user_id=eq.7f762a88-88b2-443a-8e35-ec70faf3d39c&memex_thread_id=eq.20581c5e-2325-4273-9cc1-b65736f03ba7&status=neq.closed",
      ]
    `);

    const { storage, requests } = setup();
    await runRuntimeEffect(
      storage.persistChatExecution({
        ...params,
        execution: { ...execution, taskKind: "auto_tagging" },
      }),
    );
    await runRuntimeEffect(
      storage.persistChatExecution({
        ...params,
        execution: {
          ...execution,
          request: {
            ...request,
            metadata: { ...request.metadata, persistenceOwner: "agent_runner" },
          },
        },
      }),
    );
    expect(requests).toEqual([]);
  });

  it("stops when the messages were not saved, and refuses a thread of another user", async () => {
    const params = {
      execution,
      session,
      assistantText: "",
      committedStateGeneration: 2,
      persistencePhase: "final" as const,
    };
    const unsaved = setup(openSession, { data: [] }, { data: false });
    await runRuntimeEffect(unsaved.storage.persistChatExecution(params));
    expect(unsaved.requests).toHaveLength(3);

    const foreign = setup(
      openSession,
      { data: [] },
      { data: true },
      { data: [] },
    );
    await expect(
      runRuntimeEffect(foreign.storage.persistChatExecution(params)),
    ).rejects.toThrow(
      "Provider chat thread is not owned by the execution user",
    );
  });
});

describe("AiRuntimeStorage conversation turns", () => {
  const turn = (
    id: string,
    role: string,
    text: string,
    visibility?: string,
  ) => ({
    id,
    role,
    visibility,
    content: { parts: [{ type: "text", text }] },
  });
  const rows = [
    turn("message-1", "user", "First question"),
    turn("message-2", "assistant", "Hidden", "internal"),
    {
      ...turn("message-3", "assistant", "Editor text"),
      content: {
        metadata: { memex: { llm_message: { content: " Model text " } } },
      },
    },
    turn("message-4", "user", "Second question"),
  ];
  const params = { userId: "user-1", memexThreadId: "thread-1" };

  it("lists the visible turns up to a message", async () => {
    const { storage, requests } = setup({ data: rows });
    await expect(
      runRuntimeEffect(
        storage.listConversationTurns({
          ...params,
          beforeMessageId: "message-4",
        }),
      ),
    ).resolves.toEqual([
      { role: "user", text: "First question" },
      { role: "assistant", text: "Model text" },
    ]);
    expect(requests).toMatchInlineSnapshot(`
      [
        "GET chat_thread_messages?select=id,role,content,visibility&thread_id=eq.thread-1&user_id=eq.user-1&role=in.(user,assistant)&is_draft=eq.false&order=created_at.asc,sequence.asc&offset=0&limit=500 (has signal)",
      ]
    `);
  });

  it("reads all pages, and fails for a message that is not saved", async () => {
    const { storage, requests } = setup({ data: rows }, { data: [] });
    await expect(
      runRuntimeEffect(storage.listConversationTurns(params)),
    ).resolves.toHaveLength(3);
    expect(requests[1]).toContain("offset=4");

    const missing = setup({ data: [] });
    await expect(
      runRuntimeEffect(
        missing.storage.listConversationTurns({
          ...params,
          beforeMessageId: "message-9",
        }),
      ),
    ).rejects.toThrow("Conversation restart target is not a saved message");
  });
});
