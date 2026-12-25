import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AiExecution, AiRuntimeConnection } from "../../core/types";
import {
  createRecordedDatabase,
  connectionRow,
  eventRow,
  executionRow,
  testEncryption,
} from "../utils/test-recorded-database";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import { AiRuntimeStorage } from "./ai-runtime-storage";

const execution = {
  id: "execution-1",
  userId: "user-1",
  provider: "codex",
  request: { toolPolicy: { approval: "provider_default" } },
} as AiExecution;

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

describe("AiRuntimeStorage executions", () => {
  it("creates a queued execution with its request and policies", async () => {
    const { storage, requests, bodies } = setup({ data: executionRow() });
    const created = await runRuntimeEffect(
      storage.createExecution({
        request: {
          executionId: "execution-1",
          userId: "user-1",
          taskKind: "chat",
          toolPolicy: { approval: "provider_default" },
          mcpPolicy: { memexGatewayEnabled: false, servers: [] },
        } as unknown as AiExecution["request"],
        connection: {
          id: "connection-1",
          capabilities: {
            provider: "codex",
            runtimeVersion: "runtime-1",
            adapterVersion: "adapter-1",
          },
        } as AiRuntimeConnection,
        session: { id: "session-1", stateGeneration: 2 } as Parameters<
          AiRuntimeStorage["createExecution"]
        >[0]["session"],
      }),
    );
    expect(requests).toMatchInlineSnapshot(`
      [
        "POST ai_runtime_executions?select=* (one row; return=representation)",
      ]
    `);
    expect(bodies).toMatchInlineSnapshot(`
      [
        {
          "adapter_version": "adapter-1",
          "connection_id": "connection-1",
          "expected_state_generation": 2,
          "id": "execution-1",
          "input": {
            "executionId": "execution-1",
            "mcpPolicy": {
              "memexGatewayEnabled": false,
              "servers": [],
            },
            "taskKind": "chat",
            "toolPolicy": {
              "approval": "provider_default",
            },
            "userId": "user-1",
          },
          "policy_snapshot": {
            "mcpPolicy": {
              "memexGatewayEnabled": false,
              "servers": [],
            },
            "toolPolicy": {
              "approval": "provider_default",
            },
          },
          "runtime_version": "runtime-1",
          "session_id": "session-1",
          "status": "queued",
          "task_kind": "chat",
          "user_id": "user-1",
        },
      ]
    `);
    expect(created).toMatchInlineSnapshot(`
      {
        "capabilities": {
          "adapterVersion": "adapter-1",
          "provider": "codex",
          "runtimeVersion": "runtime-1",
        },
        "connectionId": "connection-1",
        "createdAt": "2026-12-01T00:00:00.000Z",
        "error": null,
        "finishedAt": undefined,
        "id": "execution-1",
        "lastEventSequence": 0,
        "provider": "codex",
        "request": {
          "executionId": "execution-1",
          "input": {
            "text": "Hi",
            "type": "text",
          },
        },
        "result": null,
        "sessionBindingId": "session-1",
        "startedAt": "2026-12-01T00:00:01.000Z",
        "status": "running",
        "taskKind": "chat",
        "updatedAt": "2026-12-02T00:00:00.000Z",
        "userId": "user-1",
      }
    `);
  });

  it("reads an execution with its last event sequence unless the caller skips it", async () => {
    const row = executionRow({
      ai_runtime_connections: { capabilities: { provider: "claude" } },
    });
    const { storage, requests } = setup(
      { data: row },
      { data: [{ sequence: 7 }] },
      { data: row },
    );
    const withSequence = await runRuntimeEffect(
      storage.getExecution("user-1", "execution-1"),
    );
    expect(withSequence.provider).toBe("claude");
    expect(withSequence.lastEventSequence).toBe(7);
    const withoutSequence = await runRuntimeEffect(
      storage.getExecution("user-1", "execution-1", {
        includeLastEventSequence: false,
      }),
    );
    expect(withoutSequence.lastEventSequence).toBe(0);
    expect(requests).toMatchInlineSnapshot(`
      [
        "GET ai_runtime_executions?select=*,ai_runtime_connections(capabilities)&id=eq.execution-1&user_id=eq.user-1 (one row; has signal)",
        "GET ai_runtime_events?select=sequence&execution_id=eq.execution-1&user_id=eq.user-1&order=sequence.desc&limit=1 (has signal)",
        "GET ai_runtime_executions?select=*,ai_runtime_connections(capabilities)&id=eq.execution-1&user_id=eq.user-1 (one row; has signal)",
      ]
    `);
  });

  it("returns undefined for an execution that does not exist", async () => {
    const { storage, requests } = setup({ data: [] });
    await expect(
      runRuntimeEffect(
        storage.getExecutionIfExists(
          "user-1",
          "execution-1",
          execution.capabilities,
        ),
      ),
    ).resolves.toBeUndefined();
    expect(requests).toMatchInlineSnapshot(`
      [
        "GET ai_runtime_executions?select=*&id=eq.execution-1&user_id=eq.user-1 (has signal)",
      ]
    `);
  });

  it("updates the status with its start or end time and never leaves interrupted", async () => {
    const { storage, requests, bodies } = setup(
      { data: null },
      { data: null },
      { data: { id: "execution-1" } },
    );
    const owner = { userId: "user-1", executionId: "execution-1" };
    await runRuntimeEffect(
      storage.updateExecution({ ...owner, status: "running" }),
    );
    await runRuntimeEffect(
      storage.updateExecution({
        ...owner,
        status: "failed",
        error: { code: "internal_error", message: "broken", retryable: true },
      }),
    );
    await runRuntimeEffect(
      storage.updateExecution({
        ...owner,
        status: "running",
        expectedStatuses: ["waiting_for_approval", "running"],
      }),
    );
    expect(requests).toMatchInlineSnapshot(`
      [
        "PATCH ai_runtime_executions?id=eq.execution-1&user_id=eq.user-1&status=neq.interrupted&status=neq.cancelled",
        "PATCH ai_runtime_executions?id=eq.execution-1&user_id=eq.user-1&status=neq.interrupted",
        "PATCH ai_runtime_executions?id=eq.execution-1&user_id=eq.user-1&status=neq.interrupted&status=in.(waiting_for_approval,running)&select=id (one row; return=representation)",
      ]
    `);
    expect(bodies).toMatchInlineSnapshot(`
      [
        {
          "started_at": "2026-12-22T10:00:00.000Z",
          "status": "running",
        },
        {
          "completed_at": "2026-12-22T10:00:00.000Z",
          "error": {
            "code": "internal_error",
            "message": "broken",
            "retryable": true,
          },
          "status": "failed",
        },
        {
          "started_at": "2026-12-22T10:00:00.000Z",
          "status": "running",
        },
      ]
    `);
  });

  it("fails when the expected status changed", async () => {
    const { storage } = setup({ data: null });
    await expect(
      runRuntimeEffect(
        storage.updateExecution({
          userId: "user-1",
          executionId: "execution-1",
          status: "running",
          expectedStatuses: ["waiting_for_approval"],
        }),
      ),
    ).rejects.toThrow("Execution status changed");
  });

  it("starts an attempt under a lease and returns the encrypted credential", async () => {
    const { storage, requests, bodies } = setup({ data: connectionRow() });
    const stored = await runRuntimeEffect(
      storage.startExecutionAttempt({
        userId: "user-1",
        connectionId: "connection-1",
        sessionId: "session-1",
        executionId: "execution-1",
        expectedGeneration: 2,
        leaseToken: "lease-1",
      }),
    );
    expect(requests).toMatchInlineSnapshot(`
      [
        "POST rpc/start_ai_runtime_execution_attempt (one row)",
      ]
    `);
    expect(bodies).toMatchInlineSnapshot(`
      [
        {
          "p_connection_id": "connection-1",
          "p_execution_id": "execution-1",
          "p_expected_generation": 2,
          "p_lease_token": "lease-1",
          "p_session_id": "session-1",
          "p_user_id": "user-1",
        },
      ]
    `);
    expect(storage.decryptConnectionCredential(stored).credential).toBe(
      "stored-credential",
    );
  });

  it("issues an MCP token as a hash that expires after one hour and revokes it", async () => {
    const { storage, requests, bodies } = setup({ data: null }, { data: null });
    const token = await runRuntimeEffect(
      storage.issueMcpToken({
        execution,
        scopes: ["api:read"],
      }),
    );
    await runRuntimeEffect(storage.revokeMcpTokens("execution-1"));
    expect(token).toMatch(/^memex_run_[\w-]{43}$/);
    const { token_hash: tokenHash, ...stored } = bodies[0] as {
      token_hash: string;
    };
    expect(tokenHash).toMatch(/^[\w-]{43}$/);
    expect(token).not.toContain(tokenHash);
    expect(requests).toMatchInlineSnapshot(`
      [
        "POST ai_runtime_mcp_tokens",
        "PATCH ai_runtime_mcp_tokens?execution_id=eq.execution-1&revoked_at=is.null",
      ]
    `);
    expect([stored, bodies[1]]).toMatchInlineSnapshot(`
      [
        {
          "execution_id": "execution-1",
          "expires_at": "2026-12-22T11:00:00.000Z",
          "scopes": [
            "api:read",
          ],
          "user_id": "user-1",
        },
        {
          "revoked_at": "2026-12-22T10:00:00.000Z",
        },
      ]
    `);
  });
});

describe("AiRuntimeStorage execution events", () => {
  it("reads the event history in pages after the given sequence", async () => {
    const { storage, requests } = setup(
      { data: [eventRow({ sequence: 4 }), eventRow({ sequence: 5 })] },
      { data: [] },
    );
    const events = await runRuntimeEffect(
      storage.listEvents("user-1", "execution-1", 3),
    );
    expect(events.map((event) => event.sequence)).toEqual([4, 5]);
    expect(events[0]).toMatchInlineSnapshot(`
      {
        "executionId": "execution-1",
        "id": "event-1",
        "occurredAt": "2026-12-01T00:00:00.000Z",
        "provider": "codex",
        "sequence": 4,
        "status": "running",
        "type": "status",
        "version": 1,
      }
    `);
    expect(requests).toMatchInlineSnapshot(`
      [
        "GET ai_runtime_events?select=*&execution_id=eq.execution-1&user_id=eq.user-1&sequence=gt.3&order=sequence.asc&limit=500 (has signal)",
        "GET ai_runtime_events?select=*&execution_id=eq.execution-1&user_id=eq.user-1&sequence=gt.5&order=sequence.asc&limit=500 (has signal)",
      ]
    `);
  });

  it("looks for a terminal event up to a sequence", async () => {
    const { storage, requests } = setup(
      { data: [{ sequence: 2 }] },
      { data: [] },
    );
    const params = { userId: "user-1", executionId: "execution-1" };
    await expect(
      runRuntimeEffect(
        storage.hasTerminalEventThrough({ ...params, sequence: 9 }),
      ),
    ).resolves.toBe(true);
    await expect(
      runRuntimeEffect(
        storage.hasTerminalEventThrough({ ...params, sequence: 1 }),
      ),
    ).resolves.toBe(false);
    expect(requests[0]).toMatchInlineSnapshot(
      `"GET ai_runtime_events?select=sequence&execution_id=eq.execution-1&user_id=eq.user-1&sequence=lte.9&event_type=in.(completed,error)&limit=1 (has signal)"`,
    );
  });

  it("appends an event with its payload apart from its type", async () => {
    const { storage, requests, bodies } = setup({
      data: eventRow({ sequence: 6 }),
    });
    const event = await runRuntimeEffect(
      storage.appendEvent({
        execution,
        payload: { type: "status", status: "running" },
        providerEventId: "provider-event-1",
      }),
    );
    expect(event.sequence).toBe(6);
    expect(requests).toMatchInlineSnapshot(`
      [
        "POST rpc/append_ai_runtime_event",
      ]
    `);
    expect(bodies).toMatchInlineSnapshot(`
      [
        {
          "p_event_type": "status",
          "p_execution_id": "execution-1",
          "p_payload": {
            "status": "running",
          },
          "p_provider": "codex",
          "p_provider_event_id": "provider-event-1",
          "p_schema_version": 1,
          "p_user_id": "user-1",
        },
      ]
    `);
  });

  it("stores approvals, their decisions and artifacts", async () => {
    const { storage, requests, bodies } = setup(
      { data: null },
      { data: [{ id: "approval-1" }] },
      { data: null },
    );
    await runRuntimeEffect(
      storage.createApproval({
        execution,
        sessionGeneration: 2,
        approval: {
          id: "approval-1",
          metadata: { nativeRequestId: "native-1" },
        } as unknown as Parameters<
          AiRuntimeStorage["createApproval"]
        >[0]["approval"],
      }),
    );
    await runRuntimeEffect(
      storage.decideApproval({
        executionId: "execution-1",
        userId: "user-1",
        decision: {
          approvalId: "approval-1",
          decision: "rejected",
          decidedByUserId: "user-1",
          decidedAt: "2026-12-22T10:00:00.000Z",
        },
      }),
    );
    await runRuntimeEffect(
      storage.createArtifact({
        execution,
        artifact: {
          id: "artifact-1",
          title: "Notes",
          type: "text",
          storageObjectId: "objects/1",
        } as unknown as Parameters<
          AiRuntimeStorage["createArtifact"]
        >[0]["artifact"],
      }),
    );
    expect(requests).toMatchInlineSnapshot(`
      [
        "POST ai_runtime_approvals?on_conflict=id (resolution=merge-duplicates)",
        "PATCH ai_runtime_approvals?id=eq.approval-1&execution_id=eq.execution-1&user_id=eq.user-1&status=in.(pending,rejected)&select=id (return=representation)",
        "POST ai_runtime_artifacts (resolution=merge-duplicates)",
      ]
    `);
    expect(bodies).toMatchInlineSnapshot(`
      [
        {
          "execution_id": "execution-1",
          "id": "approval-1",
          "policy_snapshot": {
            "approval": "provider_default",
          },
          "provider_correlation_id": "native-1",
          "request": {
            "id": "approval-1",
            "metadata": {
              "nativeRequestId": "native-1",
            },
          },
          "session_generation": 2,
          "status": "pending",
          "tool_call_id": "approval-1",
          "user_id": "user-1",
        },
        {
          "decided_at": "2026-12-22T10:00:00.000Z",
          "decision": {
            "approvalId": "approval-1",
            "decidedAt": "2026-12-22T10:00:00.000Z",
            "decidedByUserId": "user-1",
            "decision": "rejected",
          },
          "status": "rejected",
        },
        {
          "artifact_type": "text",
          "execution_id": "execution-1",
          "id": "artifact-1",
          "payload": {
            "id": "artifact-1",
            "storageObjectId": "objects/1",
            "title": "Notes",
            "type": "text",
          },
          "storage_path": "objects/1",
          "title": "Notes",
          "user_id": "user-1",
        },
      ]
    `);
  });
});
