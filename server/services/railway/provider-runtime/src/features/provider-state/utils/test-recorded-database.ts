import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { RuntimeEncryption } from "../../core/utils/encryption";

type Row = Record<string, unknown>;
/** `table` pins an answer to a table, for reads that run at the same time. */
type RecordedAnswer = { table?: string } & (
  { data: unknown } | { error: string }
);

export const testEncryption = new RuntimeEncryption("recorded-database-test");

/** Replaces each encrypted pair with its plain text, because its IV is random. */
function readableBody(body: unknown): unknown {
  if (!body || typeof body !== "object" || Array.isArray(body)) return body;
  const row = { ...(body as Row) };
  for (const [key, ciphertext] of Object.entries(row)) {
    if (!key.endsWith("ciphertext") || !ciphertext) continue;
    const ivKey = key.replace(/ciphertext$/, "iv");
    try {
      row[key] = `encrypted:${testEncryption.decryptText({
        ciphertext: String(ciphertext),
        iv: String(row[ivKey]),
      })}`;
      delete row[ivKey];
    } catch {
      // Not encrypted by this runtime, such as the billing copy of a key.
    }
  }
  return row;
}

/**
 * The real database client on a transport that answers from `answers`, in
 * order for each table or for all, and keeps each request: method, path and query, the options that
 * change the answer, and the body.
 */
export function createRecordedDatabase(answers: RecordedAnswer[]): {
  db: SupabaseClient;
  requests: string[];
  bodies: unknown[];
} {
  const requests: string[] = [];
  const bodies: unknown[] = [];
  const remaining = [...answers];
  const respond = async (
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    const options = [
      headers.get("accept")?.includes("pgrst.object") ? "one row" : "",
      headers.get("prefer") ?? "",
      init?.signal ? "has signal" : "",
    ].filter(Boolean);
    requests.push(
      `${init?.method ?? "GET"} ${decodeURIComponent(
        url.pathname.replace("/rest/v1/", "") + url.search,
      )}${options.length ? ` (${options.join("; ")})` : ""}`,
    );
    bodies.push(
      typeof init?.body === "string"
        ? readableBody(JSON.parse(init.body))
        : undefined,
    );
    const table = url.pathname.replace("/rest/v1/", "");
    const pinned = remaining.findIndex((entry) => entry.table === table);
    const next =
      pinned >= 0 ? pinned : remaining.findIndex((entry) => !entry.table);
    const [answer] = next >= 0 ? remaining.splice(next, 1) : [];
    if (!answer) throw new Error(`Unexpected request: ${requests.at(-1)}`);
    if ("error" in answer) {
      return Response.json({ message: answer.error }, { status: 400 });
    }
    // PostgREST refuses a one-row answer for zero rows.
    return options.includes("one row") && answer.data === null
      ? Response.json(
          { code: "PGRST116", details: "The result contains 0 rows" },
          { status: 406 },
        )
      : Response.json(answer.data);
  };
  return {
    db: createClient("http://database.test", "test-key", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: respond as typeof fetch },
    }),
    requests,
    bodies,
  };
}

export function connectionRow(overrides: Row = {}): Row {
  const encrypted = testEncryption.encryptText("stored-credential");
  return {
    id: "connection-1",
    user_id: "user-1",
    provider: "codex",
    auth_mode: "subscription",
    display_name: "ChatGPT",
    provider_account_id: "account-1",
    status: "connected",
    capabilities: { provider: "codex", sessionStateMode: "encrypted_bundle" },
    credential_ciphertext: encrypted.ciphertext,
    credential_iv: encrypted.iv,
    created_at: "2026-12-01T00:00:00.000Z",
    updated_at: "2026-12-02T00:00:00.000Z",
    validated_at: "2026-12-02T00:00:00.000Z",
    last_error: null,
    runtime_metadata: {
      modelCatalog: { lastAttemptAt: "2026-12-02T00:00:00.000Z" },
      credentialVersion: 3,
      credentialPersistedAt: "2026-12-02T00:00:00.000Z",
      subscriptionAuthWork: { id: "work-1" },
    },
    ...overrides,
  };
}

export function sessionRow(overrides: Row = {}): Row {
  return {
    id: "session-1",
    user_id: "user-1",
    connection_id: "connection-1",
    memex_thread_id: "thread-1",
    task_kind: "chat",
    provider_session_id: "native-1",
    state_mode: "encrypted_bundle",
    state_generation: 2,
    workspace_id: "workspace-1",
    conversation_revision: 1,
    state_bundle_path: "bundles/2",
    state_bundle_checksum: "checksum-2",
    runtime_version: "runtime-1",
    adapter_version: "adapter-1",
    capability_snapshot: { provider: "codex" },
    created_at: "2026-12-01T00:00:00.000Z",
    updated_at: "2026-12-02T00:00:00.000Z",
    ...overrides,
  };
}

export function executionRow(overrides: Row = {}): Row {
  return {
    id: "execution-1",
    user_id: "user-1",
    connection_id: "connection-1",
    session_id: "session-1",
    task_kind: "chat",
    status: "running",
    input: { executionId: "execution-1", input: { type: "text", text: "Hi" } },
    result: null,
    error: null,
    created_at: "2026-12-01T00:00:00.000Z",
    started_at: "2026-12-01T00:00:01.000Z",
    completed_at: null,
    updated_at: "2026-12-02T00:00:00.000Z",
    ...overrides,
  };
}

export function eventRow(overrides: Row = {}): Row {
  return {
    id: "event-1",
    execution_id: "execution-1",
    sequence: 1,
    provider: "codex",
    event_type: "status",
    payload: { status: "running" },
    created_at: "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
}
