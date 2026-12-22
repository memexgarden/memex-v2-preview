import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AiExecutionRequest, AiRuntimeConnection } from "../../core/types";
import {
  connectionRow,
  createRecordedDatabase,
  executionRow,
  sessionRow,
  testEncryption,
} from "../utils/recorded-database-test-helpers";
import { AiRuntimeStorage } from "./ai-runtime-storage";

const connection = {
  id: "connection-1",
  provider: "codex",
  account: { providerAccountId: "account-1" },
  capabilities: {
    provider: "codex",
    sessionStateMode: "encrypted_bundle",
    runtimeVersion: "runtime-1",
    adapterVersion: "adapter-1",
  },
} as AiRuntimeConnection;

function chatRequest(
  overrides: Partial<AiExecutionRequest> = {},
): AiExecutionRequest {
  return {
    executionId: "execution-1",
    taskKind: "chat",
    metadata: { memexThreadId: "thread-1" },
    ...overrides,
  } as AiExecutionRequest;
}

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

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-22T10:00:00Z") });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("AiRuntimeStorage sessions", () => {
  it("creates a session for a chat that has none", async () => {
    const { storage, requests, bodies } = setup(
      { data: [] },
      { data: sessionRow() },
    );
    const session = await storage.resolveSession({
      userId: "user-1",
      connection,
      request: chatRequest(),
    });
    expect(requests).toMatchInlineSnapshot(`
      [
        "GET ai_runtime_sessions?select=*&user_id=eq.user-1&memex_thread_id=eq.thread-1",
        "POST ai_runtime_sessions?select=* (one row; return=representation)",
      ]
    `);
    expect(bodies[1]).toMatchInlineSnapshot(`
      {
        "adapter_version": "adapter-1",
        "capability_snapshot": {
          "adapterVersion": "adapter-1",
          "provider": "codex",
          "runtimeVersion": "runtime-1",
          "sessionStateMode": "encrypted_bundle",
        },
        "connection_id": "connection-1",
        "memex_thread_id": "thread-1",
        "runtime_version": "runtime-1",
        "state_generation": 0,
        "state_mode": "encrypted_bundle",
        "status": "ready",
        "task_kind": "chat",
        "user_id": "user-1",
      }
    `);
    expect(session).toMatchInlineSnapshot(`
      {
        "adapterVersion": "adapter-1",
        "capabilities": {
          "provider": "codex",
        },
        "connectionId": "connection-1",
        "conversationRevision": 1,
        "createdAt": "2026-12-01T00:00:00.000Z",
        "id": "session-1",
        "memexThreadId": "thread-1",
        "nativeSessionId": "native-1",
        "provider": "codex",
        "providerAccountId": "account-1",
        "runtimeVersion": "runtime-1",
        "stateBundleChecksum": "checksum-2",
        "stateBundleId": "bundles/2",
        "stateGeneration": 2,
        "stateMode": "encrypted_bundle",
        "taskKey": "chat",
        "updatedAt": "2026-12-02T00:00:00.000Z",
        "userId": "user-1",
        "workspaceId": "workspace-1",
      }
    `);
  });

  it("keeps the session of a chat that stays on its connection", async () => {
    const { storage, requests } = setup({ data: [sessionRow()] });
    const session = await storage.resolveSession({
      userId: "user-1",
      connection,
      request: chatRequest(),
    });
    expect(session.id).toBe("session-1");
    expect(requests).toHaveLength(1);
  });

  it("restarts the session of a chat that moved to another connection", async () => {
    const { storage, requests, bodies } = setup(
      { data: [sessionRow({ connection_id: "connection-2" })] },
      { data: "session-2" },
      { data: sessionRow({ id: "session-2" }) },
    );
    const session = await storage.resolveSession({
      userId: "user-1",
      connection,
      request: chatRequest(),
    });
    expect(session.id).toBe("session-2");
    expect(requests).toMatchInlineSnapshot(`
      [
        "GET ai_runtime_sessions?select=*&user_id=eq.user-1&memex_thread_id=eq.thread-1",
        "POST rpc/restart_ai_runtime_session",
        "GET ai_runtime_sessions?select=*&id=eq.session-2&user_id=eq.user-1 (one row)",
      ]
    `);
    expect(bodies[1]).toMatchInlineSnapshot(`
      {
        "p_adapter_version": "adapter-1",
        "p_capability_snapshot": {
          "adapterVersion": "adapter-1",
          "provider": "codex",
          "runtimeVersion": "runtime-1",
          "sessionStateMode": "encrypted_bundle",
        },
        "p_connection_id": "connection-1",
        "p_memex_thread_id": "thread-1",
        "p_restart_from_execution_id": null,
        "p_runtime_version": "runtime-1",
        "p_state_mode": "encrypted_bundle",
        "p_task_kind": "chat",
        "p_user_id": "user-1",
      }
    `);
  });

  it("restarts from an execution when the request asks for a new provider session", async () => {
    const { storage, bodies } = setup(
      { data: "session-2" },
      { data: sessionRow({ id: "session-2" }) },
    );
    await storage.resolveSession({
      userId: "user-1",
      connection,
      request: chatRequest({
        metadata: {
          memexThreadId: "thread-1",
          restartProviderSession: true,
          restartFromExecutionId: "execution-0",
        },
      }),
    });
    expect(bodies[0]).toMatchObject({
      p_restart_from_execution_id: "execution-0",
    });
  });

  it("refuses a restart without a thread or with an explicit session", async () => {
    const { storage } = setup();
    const resolve = (request: AiExecutionRequest) =>
      storage.resolveSession({ userId: "user-1", connection, request });
    await expect(
      resolve(chatRequest({ metadata: { restartProviderSession: true } })),
    ).rejects.toThrow("Provider session restart requires a Memex thread ID");
    await expect(
      resolve(
        chatRequest({
          sessionBindingId: "session-1",
          metadata: { restartProviderSession: true },
        }),
      ),
    ).rejects.toThrow(
      "Provider session restart cannot target an explicit session binding",
    );
  });

  it("uses an explicit session only with its own connection", async () => {
    const { storage } = setup(
      { data: sessionRow() },
      { data: sessionRow({ connection_id: "connection-2" }) },
    );
    const resolve = () =>
      storage.resolveSession({
        userId: "user-1",
        connection,
        request: chatRequest({ sessionBindingId: "session-1" }),
      });
    expect((await resolve()).id).toBe("session-1");
    await expect(resolve()).rejects.toThrow(
      "Session is pinned to a different connection",
    );
  });

  it("reads the connection of a thread's session", async () => {
    const { storage, requests } = setup(
      { data: [{ connection_id: "connection-1" }] },
      { data: [] },
    );
    await expect(
      storage.getThreadSessionConnectionId("user-1", "thread-1"),
    ).resolves.toBe("connection-1");
    await expect(
      storage.getThreadSessionConnectionId("user-1", "thread-2"),
    ).resolves.toBeUndefined();
    expect(requests[0]).toMatchInlineSnapshot(
      `"GET ai_runtime_sessions?select=connection_id&user_id=eq.user-1&memex_thread_id=eq.thread-1"`,
    );
  });

  it("commits a checkpoint and releases only its own lease", async () => {
    const { storage, requests, bodies } = setup({ data: null }, { data: null });
    await storage.commitCheckpoint({
      sessionId: "session-1",
      executionId: "execution-1",
      expectedGeneration: 2,
      leaseToken: "lease-1",
      nativeSessionId: "native-1",
      stateBundlePath: "bundles/3",
      stateBundleChecksum: "checksum-3",
      lastSequence: 9,
    });
    await storage.releaseSessionLease({
      sessionId: "session-1",
      executionId: "execution-1",
      leaseToken: "lease-1",
    });
    expect(requests).toMatchInlineSnapshot(`
      [
        "POST rpc/commit_ai_runtime_session_checkpoint",
        "PATCH ai_runtime_sessions?id=eq.session-1&lease_execution_id=eq.execution-1&lease_token=eq.lease-1",
      ]
    `);
    expect(bodies).toMatchInlineSnapshot(`
      [
        {
          "p_execution_id": "execution-1",
          "p_expected_generation": 2,
          "p_last_committed_sequence": 9,
          "p_lease_token": "lease-1",
          "p_provider_session_id": "native-1",
          "p_session_id": "session-1",
          "p_state_bundle_checksum": "checksum-3",
          "p_state_bundle_path": "bundles/3",
          "p_status": "ready",
        },
        {
          "lease_execution_id": null,
          "lease_expires_at": null,
          "lease_token": null,
          "status": "ready",
        },
      ]
    `);
  });

  it("lists the recent checkpoints of a connection", async () => {
    const { storage, requests } = setup({
      data: [sessionRow(), sessionRow({ state_bundle_path: "" })],
    });
    const checkpoints = await storage.getRecentConnectionCheckpoints({
      userId: "user-1",
      connectionId: "connection-1",
      updatedAfter: "2026-12-01T00:00:00.000Z",
    });
    expect(checkpoints).toMatchInlineSnapshot(`
      [
        {
          "checkpoint": {
            "checksum": "checksum-2",
            "generation": 2,
            "objectPath": "bundles/2",
          },
          "sessionId": "session-1",
        },
      ]
    `);
    expect(requests).toMatchInlineSnapshot(`
      [
        "GET ai_runtime_sessions?select=id,state_bundle_path,state_bundle_checksum,state_generation&user_id=eq.user-1&connection_id=eq.connection-1&status=eq.ready&state_bundle_path=not.is.null&updated_at=gt.2026-12-01T00:00:00.000Z&order=updated_at.desc&limit=5",
      ]
    `);
  });
});

describe("AiRuntimeStorage conversation restart", () => {
  it("resolves the restart target with its checkpoint", async () => {
    const { storage, bodies } = setup(
      {
        data: {
          currentSessionId: "session-1",
          conversationRevision: 1,
          checkpoint: {
            executionId: "execution-0",
            nativeSessionId: "native-1",
            stateBundleId: "bundles/1",
            stateBundleChecksum: "checksum-1",
            stateGeneration: 1,
            workspaceId: "workspace-1",
            runtimeVersion: "runtime-1",
            adapterVersion: "adapter-1",
            capabilities: { provider: "codex" },
          },
        },
      },
      { data: { conversationRevision: 0 } },
    );
    const params = {
      userId: "user-1",
      connectionId: "connection-1",
      threadId: "thread-1",
      messageId: "message-1",
    };
    const target = await storage.resolveConversationRestart({
      ...params,
      expectedRevision: 1,
    });
    expect(target).toMatchInlineSnapshot(`
      {
        "checkpoint": {
          "adapterVersion": "adapter-1",
          "capabilities": {
            "provider": "codex",
          },
          "executionId": "execution-0",
          "nativeSessionId": "native-1",
          "runtimeVersion": "runtime-1",
          "stateBundleChecksum": "checksum-1",
          "stateBundleId": "bundles/1",
          "stateGeneration": 1,
          "workspaceId": "workspace-1",
        },
        "conversationRevision": 1,
        "currentSessionId": "session-1",
      }
    `);
    expect(bodies[0]).toMatchInlineSnapshot(`
      {
        "p_connection_id": "connection-1",
        "p_expected_revision": 1,
        "p_memex_thread_id": "thread-1",
        "p_restart_message_id": "message-1",
        "p_user_id": "user-1",
      }
    `);
    await expect(storage.resolveConversationRestart(params)).resolves.toEqual({
      currentSessionId: undefined,
      conversationRevision: 0,
    });
  });

  it("restarts a conversation in one database call", async () => {
    const { storage, requests, bodies } = setup({
      data: {
        session: sessionRow(),
        execution: executionRow(),
        created: true,
      },
    });
    const restarted = await storage.restartConversation({
      userId: "user-1",
      connection,
      request: chatRequest(),
      currentSessionId: "session-1",
    });
    expect(restarted.session.providerAccountId).toBe("account-1");
    expect(restarted.execution.id).toBe("execution-1");
    expect(restarted.created).toBe(true);
    expect(requests).toMatchInlineSnapshot(`
      [
        "POST rpc/restart_ai_runtime_conversation",
      ]
    `);
    expect(bodies).toMatchInlineSnapshot(`
      [
        {
          "p_connection_id": "connection-1",
          "p_expected_session_id": "session-1",
          "p_request": {
            "executionId": "execution-1",
            "metadata": {
              "memexThreadId": "thread-1",
            },
            "taskKind": "chat",
          },
          "p_user_id": "user-1",
        },
      ]
    `);
  });
});

describe("AiRuntimeStorage task preferences", () => {
  const preference = {
    task_kind: "chat",
    connection_id: "connection-1",
    model_id: "gpt-5",
    beta_enabled: true,
    updated_at: "2026-12-02T00:00:00.000Z",
  };

  it("reads the accounts and preferences that a task can select", async () => {
    const { storage, requests } = setup({
      data: {
        connections: [connectionRow()],
        legacyConnections: [{ id: "connection-0", provider: "claude" }],
        preferences: [preference],
      },
    });
    const context = await storage.getTaskSelectionContext({
      userId: "user-1",
      taskKind: "auto_tagging",
    });
    expect(context.connections.map(({ id }) => id)).toEqual(["connection-1"]);
    expect(context.legacyConnections).toEqual([
      { id: "connection-0", provider: "claude" },
    ]);
    expect(context.preferences).toMatchInlineSnapshot(`
      [
        {
          "betaEnabled": true,
          "connectionId": "connection-1",
          "modelId": "gpt-5",
          "taskKind": "chat",
          "updatedAt": "2026-12-02T00:00:00.000Z",
        },
      ]
    `);
    expect(requests).toMatchInlineSnapshot(`
      [
        "GET user_profiles?select=connections:ai_runtime_connections!ai_runtime_connections_user_id_fkey(id,user_id,provider,auth_mode,display_name,provider_account_id,status,capabilities,created_at,updated_at,validated_at,last_error,runtime_metadata),legacyConnections:ai_runtime_connections!ai_runtime_connections_user_id_fkey(id,provider),preferences:ai_runtime_task_preferences!ai_runtime_task_preferences_user_id_fkey(*)&id=eq.user-1&connections.status=neq.revoked&connections.order=updated_at.desc&preferences.task_kind=in.(auto_tagging,chat) (one row)",
      ]
    `);
  });

  it("keeps the saved model when a new preference does not name one", async () => {
    const { storage, requests, bodies } = setup(
      { data: connectionRow() },
      { data: [preference] },
      { data: { ...preference, model_id: " " } },
    );
    const saved = await storage.putTaskPreference({
      userId: "user-1",
      taskKind: "chat",
      connectionId: "connection-1",
      betaEnabled: true,
    });
    expect(saved.modelId).toBeNull();
    expect(requests.slice(1)).toMatchInlineSnapshot(`
      [
        "GET ai_runtime_task_preferences?select=*&user_id=eq.user-1&task_kind=eq.chat",
        "POST ai_runtime_task_preferences?on_conflict=user_id,task_kind&select=* (one row; resolution=merge-duplicates, return=representation)",
      ]
    `);
    expect(bodies[2]).toMatchInlineSnapshot(`
      {
        "beta_enabled": true,
        "connection_id": "connection-1",
        "model_id": "gpt-5",
        "task_kind": "chat",
        "user_id": "user-1",
      }
    `);
  });

  it("returns null without a preference and deletes one", async () => {
    const { storage, requests } = setup({ data: [] }, { data: null });
    const params = { userId: "user-1", taskKind: "chat" as const };
    await expect(storage.getTaskPreference(params)).resolves.toBeNull();
    await storage.deleteTaskPreference(params);
    expect(requests[1]).toMatchInlineSnapshot(
      `"DELETE ai_runtime_task_preferences?user_id=eq.user-1&task_kind=eq.chat"`,
    );
  });
});
