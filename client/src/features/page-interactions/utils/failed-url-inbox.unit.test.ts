import { getEventListeners } from "node:events";
import { createClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CommonDatabase } from "@app/common/features/core/database/database-client-types";
import { PageInteractionsStorage } from "@app/common/features/page-interactions/storage/page-interactions-storage";
import { deleteFailedUrlInboxEntry } from "./failed-url-inbox";
import type { OperationContext } from "./operation-context";

const API_URL = "http://127.0.0.1:54321";

interface InboxRow {
  id: string;
  user_id: string;
  source: string;
  overall_status: string;
  current_stage: string;
  fetch_status: string;
  last_error_stage: string;
  parent_request_id: string | null;
}

type DeleteAttemptBehavior =
  | { type: "succeed" }
  | { type: "throw"; error: Error }
  | { type: "postgrest-error"; status: number; code: string; message: string };

interface DeleteRequestRecord {
  id: string | null;
  userId: string | null;
  at: number;
}

let dbSeq = 0;

function stripEq(param: string | null): string | null {
  return param?.startsWith("eq.") ? param.slice(3) : param;
}

function createFailedInboxRow(params: {
  id: string;
  userId: string;
}): InboxRow {
  return {
    id: params.id,
    user_id: params.userId,
    source: "save-content-entity",
    overall_status: "failed",
    current_stage: "fetch",
    fetch_status: "failed",
    last_error_stage: "fetch",
    parent_request_id: null,
  };
}

function createDeleteHarness(options: {
  userId?: string | null;
  entryId?: string;
  onDelete: (attempt: number) => DeleteAttemptBehavior;
}) {
  const userId = options.userId === null ? null : (options.userId ?? "user-1");
  const entryId = options.entryId ?? "entry-1";
  const rows = new Map<string, InboxRow>();
  if (userId) {
    rows.set(entryId, createFailedInboxRow({ id: entryId, userId }));
  }

  const deleteRequests: DeleteRequestRecord[] = [];
  let deleteAttempts = 0;

  const postgrestFetch: typeof fetch = async (input, init) => {
    const url = new URL(
      typeof input === "string" || input instanceof URL ? input : input.url,
    );
    const method = (
      init?.method ?? (input instanceof Request ? input.method : "GET")
    ).toUpperCase();
    const table = url.pathname.split("/").pop();
    if (table !== "content_processing_requests") {
      throw new Error(`Unexpected table: ${table}`);
    }

    const reqId = stripEq(url.searchParams.get("id"));
    const reqUserId = stripEq(url.searchParams.get("user_id"));

    if (method === "DELETE") {
      deleteAttempts += 1;
      deleteRequests.push({ id: reqId, userId: reqUserId, at: Date.now() });
      const behavior = options.onDelete(deleteAttempts);
      if (behavior.type === "throw") {
        throw behavior.error;
      }
      if (behavior.type === "postgrest-error") {
        return new Response(
          JSON.stringify({
            code: behavior.code,
            message: behavior.message,
            details: null,
            hint: null,
          }),
          {
            status: behavior.status,
            headers: { "content-type": "application/json" },
          },
        );
      }
      const deleted: Array<{ id: string }> = [];
      if (reqId && reqUserId) {
        const row = rows.get(reqId);
        if (
          row &&
          row.user_id === reqUserId &&
          row.source === "save-content-entity" &&
          row.overall_status === "failed" &&
          row.current_stage === "fetch" &&
          row.fetch_status === "failed" &&
          row.last_error_stage === "fetch" &&
          row.parent_request_id === null
        ) {
          rows.delete(reqId);
          deleted.push({ id: row.id });
        }
      }
      return new Response(JSON.stringify(deleted), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }

    if (method === "GET") {
      const match =
        reqId && reqUserId
          ? rows.get(reqId)?.user_id === reqUserId
            ? { id: reqId }
            : null
          : null;
      return new Response(JSON.stringify(match), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }

    throw new Error(`Unexpected method: ${method}`);
  };

  const db = createClient<CommonDatabase>(API_URL, "local-anon-key", {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      storageKey: `failed-url-inbox-${++dbSeq}`,
    },
    global: { fetch: postgrestFetch },
  });
  const storage = new PageInteractionsStorage({ storage: db });
  const getCurrentUser = vi.fn(async () => (userId ? { uid: userId } : null));
  const ctx = {
    deps: {
      services: { auth: { getCurrentUser } },
      storage: { pageInteractions: storage },
    },
    events: { emitDetached: vi.fn() },
    getCallingTabId: () => undefined,
  } as unknown as OperationContext;

  return { ctx, getCurrentUser, deleteRequests, rows };
}

describe("deleteFailedUrlInboxEntry", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("retries fetch transport errors at 500ms and 1000ms and deletes the stored row", async () => {
    const { ctx, getCurrentUser, deleteRequests, rows } = createDeleteHarness({
      userId: "user-42",
      entryId: "entry-7",
      onDelete: (attempt) =>
        attempt < 3
          ? { type: "throw", error: new TypeError("Failed to fetch") }
          : { type: "succeed" },
    });
    const input = { id: "entry-7" };
    const start = Date.now();
    const deletion = deleteFailedUrlInboxEntry(ctx, input);
    input.id = "mutated-entry";

    await vi.advanceTimersByTimeAsync(499);
    expect(deleteRequests).toHaveLength(1);
    expect(rows.has("entry-7")).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(deleteRequests).toHaveLength(2);
    expect(rows.has("entry-7")).toBe(true);
    await vi.advanceTimersByTimeAsync(999);
    expect(deleteRequests).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    await deletion;

    expect(rows.has("entry-7")).toBe(false);
    expect(getCurrentUser).toHaveBeenCalledTimes(1);
    expect(deleteRequests).toEqual([
      { id: "entry-7", userId: "user-42", at: start },
      { id: "entry-7", userId: "user-42", at: start + 500 },
      { id: "entry-7", userId: "user-42", at: start + 1_500 },
    ]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("rejects after 2 retries without scheduling another timer and leaves the row stored", async () => {
    const errors: Error[] = [];
    const { ctx, deleteRequests, rows } = createDeleteHarness({
      onDelete: () => {
        const error = new TypeError("Failed to fetch");
        errors.push(error);
        return { type: "throw", error };
      },
    });
    const deletion = deleteFailedUrlInboxEntry(ctx, { id: "entry-1" }).catch(
      (error: unknown) => error,
    );

    await vi.advanceTimersByTimeAsync(1_500);
    const rejected = await deletion;
    expect(rejected).toMatchObject({
      message: expect.stringContaining("Failed to fetch"),
    });
    expect(deleteRequests).toHaveLength(3);
    expect(errors).toHaveLength(3);
    expect(rows.has("entry-1")).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("never retries abort errors or coded PostgREST database failures", async () => {
    const abortError = new DOMException("Aborted", "AbortError");
    const abortHarness = createDeleteHarness({
      onDelete: () => ({ type: "throw", error: abortError }),
    });
    await expect(
      deleteFailedUrlInboxEntry(abortHarness.ctx, { id: "entry-1" }),
    ).rejects.toMatchObject({ message: expect.stringContaining("Aborted") });
    expect(abortHarness.deleteRequests).toHaveLength(1);
    expect(abortHarness.rows.has("entry-1")).toBe(true);
    expect(vi.getTimerCount()).toBe(0);

    const dbHarness = createDeleteHarness({
      onDelete: () => ({
        type: "postgrest-error",
        status: 409,
        code: "23505",
        message: "Failed to fetch",
      }),
    });
    await expect(
      deleteFailedUrlInboxEntry(dbHarness.ctx, { id: "entry-1" }),
    ).rejects.toMatchObject({ code: "23505", message: "Failed to fetch" });
    expect(dbHarness.deleteRequests).toHaveLength(1);
    expect(dbHarness.rows.has("entry-1")).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("releases the backoff timer and skips remaining attempts when aborted", async () => {
    const { ctx, deleteRequests, rows } = createDeleteHarness({
      onDelete: () => ({
        type: "throw",
        error: new TypeError("Failed to fetch"),
      }),
    });
    const caller = new AbortController();
    const deletion = deleteFailedUrlInboxEntry(
      ctx,
      { id: "entry-1" },
      { signal: caller.signal },
    ).catch((error: unknown) => error);

    await vi.advanceTimersByTimeAsync(250);
    expect(deleteRequests).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(1);

    caller.abort(new Error("caller cancelled"));
    expect(await deletion).toBe(caller.signal.reason);
    expect(vi.getTimerCount()).toBe(0);
    expect(getEventListeners(caller.signal, "abort")).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(2_000);
    expect(deleteRequests).toHaveLength(1);
    expect(rows.has("entry-1")).toBe(true);
  });
});
