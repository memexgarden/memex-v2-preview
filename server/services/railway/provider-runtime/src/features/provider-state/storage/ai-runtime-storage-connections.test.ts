import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AiRuntimeCapabilitySnapshot } from "../../core/types";
import {
  connectionRow,
  createRecordedDatabase,
  testEncryption,
} from "../utils/test-recorded-database";
import { AiRuntimeStorage } from "./ai-runtime-storage";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";

const capabilities = { provider: "codex" } as AiRuntimeCapabilitySnapshot;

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

function codexCredential(subject: string): string {
  const claims = Buffer.from(JSON.stringify({ sub: subject }));
  const auth = {
    tokens: { id_token: `header.${claims.toString("base64url")}.signature` },
  };
  return JSON.stringify({
    version: 1,
    files: [
      {
        path: "auth.json",
        content: Buffer.from(JSON.stringify(auth)).toString("base64"),
      },
    ],
  });
}

function storedCredential(credential: string) {
  const encrypted = testEncryption.encryptText(credential);
  return {
    credential_ciphertext: encrypted.ciphertext,
    credential_iv: encrypted.iv,
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-22T10:00:00Z") });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("AiRuntimeStorage connections", () => {
  it("stores a new API key encrypted, with the last four characters of the key as its hint", async () => {
    const { storage, requests, bodies } = setup({ data: connectionRow() });
    const credential = JSON.stringify({
      version: 1,
      apiKey: "sk-kimi-1234",
      baseUrl: "https://api.moonshot.ai/v1",
    });
    await runRuntimeEffect(
      storage.createConnection({
        userId: "user-1",
        provider: "kimi",
        authMode: "api_key",
        displayName: "Kimi",
        credential,
        capabilities,
      }),
    );
    expect(requests).toMatchInlineSnapshot(`
      [
        "POST ai_runtime_connections?select=* (one row; return=representation)",
      ]
    `);
    expect(bodies).toMatchInlineSnapshot(`
      [
        {
          "auth_mode": "api_key",
          "capabilities": {
            "provider": "codex",
          },
          "credential_ciphertext": "encrypted:{"version":1,"apiKey":"sk-kimi-1234","baseUrl":"https://api.moonshot.ai/v1"}",
          "credential_hint": "1234",
          "display_name": "Kimi",
          "provider": "kimi",
          "status": "connected",
          "user_id": "user-1",
          "validated_at": "2026-12-22T10:00:00.000Z",
        },
      ]
    `);
  });

  it("lists the user's connections without their credentials or auth work", async () => {
    const { storage, requests } = setup({
      data: [connectionRow({ last_error: { message: "expired" } })],
    });
    const connections = await runRuntimeEffect(
      storage.listConnections("user-1"),
    );
    expect(requests).toMatchInlineSnapshot(`
      [
        "GET ai_runtime_connections?select=id,user_id,provider,auth_mode,display_name,provider_account_id,status,capabilities,created_at,updated_at,validated_at,last_error,runtime_metadata&user_id=eq.user-1&status=neq.revoked&order=updated_at.desc (has signal)",
      ]
    `);
    expect(connections).toMatchInlineSnapshot(`
      [
        {
          "account": {
            "displayName": "ChatGPT",
            "providerAccountId": "account-1",
          },
          "authMode": "subscription",
          "capabilities": {
            "provider": "codex",
            "sessionStateMode": "encrypted_bundle",
          },
          "createdAt": "2026-12-01T00:00:00.000Z",
          "credential": {
            "encryptedSecretId": "connection-1",
            "id": "connection-1",
            "version": 1,
          },
          "error": "{"message":"expired"}",
          "id": "connection-1",
          "metadata": {
            "modelCatalog": {
              "lastAttemptAt": "2026-12-02T00:00:00.000Z",
            },
          },
          "provider": "codex",
          "status": "connected",
          "updatedAt": "2026-12-02T00:00:00.000Z",
          "userId": "user-1",
          "validatedAt": "2026-12-02T00:00:00.000Z",
        },
      ]
    `);
  });

  it("reads one connection of the user and reports a failed read", async () => {
    const { storage, requests } = setup(
      { data: connectionRow() },
      { error: "no rows" },
    );
    expect(
      (await runRuntimeEffect(storage.getConnection("user-1", "connection-1")))
        .id,
    ).toBe("connection-1");
    await expect(
      runRuntimeEffect(storage.getConnection("user-1", "other")),
    ).rejects.toThrow("no rows");
    expect(requests).toMatchInlineSnapshot(`
      [
        "GET ai_runtime_connections?select=id,user_id,provider,auth_mode,display_name,provider_account_id,status,capabilities,created_at,updated_at,validated_at,last_error,runtime_metadata&id=eq.connection-1&user_id=eq.user-1 (one row; has signal)",
        "GET ai_runtime_connections?select=id,user_id,provider,auth_mode,display_name,provider_account_id,status,capabilities,created_at,updated_at,validated_at,last_error,runtime_metadata&id=eq.other&user_id=eq.user-1 (one row; has signal)",
      ]
    `);
  });

  it("checks the owners of connected accounts in pages of 100 ids", async () => {
    const { storage, requests } = setup(
      { data: [{ id: "c-0", user_id: "user-1" }] },
      { data: [{ id: "c-100", user_id: "user-2" }] },
    );
    const owners = await runRuntimeEffect(
      storage.getAuthorizedConnectionOwners(
        Array.from({ length: 101 }, (_, index) => `c-${index}`),
      ),
    );
    expect([...owners]).toEqual([
      ["c-0", "user-1"],
      ["c-100", "user-2"],
    ]);
    expect(requests).toHaveLength(2);
    expect(requests[1]).toMatchInlineSnapshot(
      `"GET ai_runtime_connections?select=id,user_id&id=in.(c-100)&status=eq.connected (has signal)"`,
    );
  });

  it("pages through the connected accounts by id", async () => {
    const { storage, requests } = setup({ data: [] }, { data: [] });
    await runRuntimeEffect(storage.listConnectedConnections(undefined, 20));
    await runRuntimeEffect(
      storage.listConnectedConnections("connection-1", 20),
    );
    expect(requests).toMatchInlineSnapshot(`
      [
        "GET ai_runtime_connections?select=*&status=eq.connected&order=id.asc&limit=20 (has signal)",
        "GET ai_runtime_connections?select=*&status=eq.connected&order=id.asc&limit=20&id=gt.connection-1 (has signal)",
      ]
    `);
  });

  it("decrypts a stored credential with its version, work and save time", async () => {
    const { storage, requests } = setup({
      data: connectionRow(storedCredential("secret")),
    });
    const stored = await runRuntimeEffect(
      storage.getConnectionCredential("user-1", "connection-1"),
    );
    expect(requests).toMatchInlineSnapshot(`
      [
        "GET ai_runtime_connections?select=*&id=eq.connection-1&user_id=eq.user-1&status=neq.revoked (one row; has signal)",
      ]
    `);
    expect({ ...stored, connection: stored.connection.id }).toEqual({
      connection: "connection-1",
      credential: "secret",
      credentialIv: expect.any(String),
      credentialVersion: 3,
      credentialWorkId: "work-1",
      credentialPersistedAt: "2026-12-02T00:00:00.000Z",
    });
  });

  it("does not decrypt an OpenRouter key that needs a new connection", async () => {
    const { storage } = setup({
      data: connectionRow({ provider: "openrouter", status: "invalid" }),
    });
    await expect(
      runRuntimeEffect(
        storage.getConnectionCredential("user-1", "connection-1"),
      ),
    ).rejects.toThrow("Reconnect the OpenRouter key in account settings");
  });

  it("clears the credential of a revoked connection and keeps its row", async () => {
    const { storage, requests, bodies } = setup({ data: null });
    await runRuntimeEffect(storage.revokeConnection("user-1", "connection-1"));
    expect(requests).toMatchInlineSnapshot(`
      [
        "PATCH ai_runtime_connections?id=eq.connection-1&user_id=eq.user-1",
      ]
    `);
    expect(bodies).toMatchInlineSnapshot(`
      [
        {
          "credential_ciphertext": "",
          "credential_hint": null,
          "credential_iv": "",
          "status": "revoked",
        },
      ]
    `);
  });

  it("saves the runtime copy of an OpenRouter key next to the billing copy", async () => {
    const { storage, requests, bodies } = setup({ data: connectionRow() });
    await runRuntimeEffect(
      storage.saveOpenRouterCredential({
        userId: "user-1",
        billing: {
          ciphertext: "billing-ciphertext",
          iv: "billing-iv",
          keyHint: "wxyz",
        } as Parameters<
          AiRuntimeStorage["saveOpenRouterCredential"]
        >[0]["billing"],
        credential: "sk-or-abcd",
        capabilities,
      }),
    );
    expect(requests).toMatchInlineSnapshot(`
      [
        "POST rpc/save_openrouter_credential (one row)",
      ]
    `);
    expect(bodies).toMatchInlineSnapshot(`
      [
        {
          "p_billing_ciphertext": "billing-ciphertext",
          "p_billing_iv": "billing-iv",
          "p_capabilities": {
            "provider": "codex",
          },
          "p_key_hint": "wxyz",
          "p_runtime_ciphertext": "encrypted:sk-or-abcd",
          "p_runtime_hint": "abcd",
          "p_user_id": "user-1",
        },
      ]
    `);
  });

  it("stores a validation result only for the credential that was checked", async () => {
    const { storage, requests, bodies } = setup(
      { data: connectionRow() },
      { data: connectionRow() },
    );
    const params = {
      userId: "user-1",
      connectionId: "connection-1",
      credentialIv: "iv-1",
    };
    await runRuntimeEffect(
      storage.setConnectionValidation({ ...params, valid: true }),
    );
    await runRuntimeEffect(
      storage.setConnectionValidation({
        ...params,
        valid: false,
        error: "bad key",
      }),
    );
    expect(requests[0]).toMatchInlineSnapshot(
      `"PATCH ai_runtime_connections?id=eq.connection-1&user_id=eq.user-1&credential_iv=eq.iv-1&status=neq.revoked&select=* (one row; return=representation)"`,
    );
    expect(bodies).toMatchInlineSnapshot(`
      [
        {
          "last_error": null,
          "status": "connected",
          "validated_at": "2026-12-22T10:00:00.000Z",
        },
        {
          "last_error": {
            "message": "bad key",
            "occurredAt": "2026-12-22T10:00:00.000Z",
          },
          "status": "invalid",
        },
      ]
    `);
  });
});

describe("AiRuntimeStorage model catalog", () => {
  const catalog = { lastAttemptAt: "2026-12-22T10:00:00.000Z" };
  const params = {
    userId: "user-1",
    connectionId: "connection-1",
    catalog,
    expectedLastAttemptAt: "2026-12-02T00:00:00.000Z",
  };

  it("replaces only the catalog and reads again after a conflicting update", async () => {
    const { storage, requests, bodies } = setup(
      { data: connectionRow() },
      { data: null },
      { data: connectionRow({ updated_at: "2026-12-03T00:00:00.000Z" }) },
      { data: { id: "connection-1" } },
    );
    await expect(
      runRuntimeEffect(storage.replaceConnectionModelCatalog(params)),
    ).resolves.toBe(true);
    expect(requests).toMatchInlineSnapshot(`
      [
        "GET ai_runtime_connections?select=runtime_metadata,updated_at,status&id=eq.connection-1&user_id=eq.user-1 (one row; has signal)",
        "PATCH ai_runtime_connections?id=eq.connection-1&user_id=eq.user-1&status=eq.connected&updated_at=eq.2026-12-02T00:00:00.000Z&select=id (one row; return=representation)",
        "GET ai_runtime_connections?select=runtime_metadata,updated_at,status&id=eq.connection-1&user_id=eq.user-1 (one row; has signal)",
        "PATCH ai_runtime_connections?id=eq.connection-1&user_id=eq.user-1&status=eq.connected&updated_at=eq.2026-12-03T00:00:00.000Z&select=id (one row; return=representation)",
      ]
    `);
    expect(bodies.at(-1)).toMatchInlineSnapshot(`
      {
        "runtime_metadata": {
          "credentialPersistedAt": "2026-12-02T00:00:00.000Z",
          "credentialVersion": 3,
          "modelCatalog": {
            "lastAttemptAt": "2026-12-22T10:00:00.000Z",
          },
          "subscriptionAuthWork": {
            "id": "work-1",
          },
        },
      }
    `);
  });

  it("keeps a catalog that another discovery replaced", async () => {
    const { storage, requests } = setup({
      data: connectionRow({ runtime_metadata: { modelCatalog: catalog } }),
    });
    await expect(
      runRuntimeEffect(storage.replaceConnectionModelCatalog(params)),
    ).resolves.toBe(false);
    expect(requests).toHaveLength(1);
  });

  it("fails after three conflicting updates", async () => {
    const { storage, requests } = setup(
      ...Array.from({ length: 3 }, () => [
        { data: connectionRow() },
        { data: null },
      ]).flat(),
    );
    await expect(
      runRuntimeEffect(storage.replaceConnectionModelCatalog(params)),
    ).rejects.toThrow(
      "Model catalog update conflicted with another connection update",
    );
    expect(requests).toHaveLength(6);
  });
});

describe("AiRuntimeStorage subscription credentials", () => {
  const owner = {
    userId: "user-1",
    connectionId: "connection-1",
    leaseToken: "lease-1",
  };

  it("saves, commits, claims and releases through the lease functions", async () => {
    const { storage, requests, bodies } = setup(
      { data: null },
      { data: 4 },
      {
        data: [
          {
            claimed: true,
            credential_version: 4,
            claim_expires_at: "2026-12-22T10:01:00.000Z",
          },
        ],
      },
      { data: null },
    );
    await runRuntimeEffect(
      storage.saveSubscriptionCredential({ ...owner, credential: "new" }),
    );
    await expect(
      runRuntimeEffect(
        storage.updateSubscriptionAuthWork({
          ...owner,
          action: "commit",
          workId: "work-1",
          expectedVersion: 3,
          credential: "refreshed",
        }),
      ),
    ).resolves.toBe(4);
    const claim = { userId: "user-1", connectionId: "connection-1" };
    await expect(
      runRuntimeEffect(
        storage.claimSubscriptionRefresh({ ...claim, claimToken: "claim-1" }),
      ),
    ).resolves.toEqual({
      claimed: true,
      credentialVersion: 4,
      claimExpiresAt: "2026-12-22T10:01:00.000Z",
    });
    await runRuntimeEffect(
      storage.releaseSubscriptionRefresh({
        ...claim,
        claimToken: "claim-1",
      }),
    );
    expect(requests).toMatchInlineSnapshot(`
      [
        "POST rpc/save_ai_runtime_connection_credential",
        "POST rpc/update_ai_runtime_subscription_auth (has signal)",
        "POST rpc/claim_ai_runtime_subscription_refresh (has signal)",
        "POST rpc/release_ai_runtime_subscription_refresh (has signal)",
      ]
    `);
    expect(bodies).toMatchInlineSnapshot(`
      [
        {
          "p_ciphertext": "encrypted:new",
          "p_connection_id": "connection-1",
          "p_lease_token": "lease-1",
          "p_user_id": "user-1",
        },
        {
          "p_action": "commit",
          "p_ciphertext": "encrypted:refreshed",
          "p_connection_id": "connection-1",
          "p_expected_version": 3,
          "p_lease_token": "lease-1",
          "p_user_id": "user-1",
          "p_work_id": "work-1",
        },
        {
          "p_claim_token": "claim-1",
          "p_connection_id": "connection-1",
          "p_lease_seconds": 60,
          "p_user_id": "user-1",
        },
        {
          "p_claim_token": "claim-1",
          "p_connection_id": "connection-1",
          "p_user_id": "user-1",
        },
      ]
    `);
  });

  it("refuses a refresh claim without a row", async () => {
    const { storage } = setup({ data: [] });
    await expect(
      runRuntimeEffect(
        storage.claimSubscriptionRefresh({ ...owner, claimToken: "claim-1" }),
      ),
    ).rejects.toThrow("Subscription refresh claim returned no row");
  });

  it("connects a new ChatGPT account and reuses the row of a known account", async () => {
    const credential = codexCredential("subject-1");
    const connect = (storage: AiRuntimeStorage) =>
      runRuntimeEffect(
        storage.connectCodexSubscription({
          userId: "user-1",
          displayName: "ChatGPT",
          credential,
          capabilities,
        }),
      );
    const added = setup({ data: [] }, { data: connectionRow() });
    await connect(added.storage);
    expect(added.bodies[1]).toMatchObject({
      provider: "codex",
      auth_mode: "subscription",
      provider_account_id: "subject-1",
      credential_hint: "subscription",
    });

    // Two rows of the same account: the one that needs a sign-in wins.
    const known = [
      connectionRow({ id: "connection-1", ...storedCredential(credential) }),
      connectionRow({
        id: "connection-2",
        status: "reauthentication_required",
        provider_account_id: "subject-1",
      }),
    ];
    const reused = setup(
      { data: known },
      { data: known[0] },
      { data: known[1] },
      { data: null },
      { data: known[1] },
    );
    expect((await connect(reused.storage)).id).toBe("connection-2");
    expect(reused.requests.map((request) => request.split("?")[0])).toEqual([
      "GET ai_runtime_connections",
      "GET ai_runtime_connections",
      "GET ai_runtime_connections",
      "POST rpc/save_ai_runtime_connection_credential",
      "GET ai_runtime_connections",
    ]);
    expect(reused.bodies[3]).toMatchObject({
      p_connection_id: "connection-2",
      p_ciphertext: `encrypted:${credential}`,
    });
  });
});
