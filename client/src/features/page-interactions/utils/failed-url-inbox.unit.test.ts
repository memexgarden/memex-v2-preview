import { getEventListeners } from "node:events";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { installExpectedConsoleCallTracker } from "@app/common/features/core/utils/expected-console";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";

/** One failed URL in the database, with a connection that a test can break. */
async function setup() {
  const { db, sql, modules, firstUser } = await setupSharedReadApp();
  const { rows } = await sql.query<{ id: string }>(
    `insert into public.content_processing_requests
       (user_id, original_payload, overall_status, fetch_status, last_error_stage)
     values ($1, '{"data":{"url":"https://en.wikipedia.org/wiki/Memex"}}', 'failed', 'failed', 'fetch')
     returning id`,
    [firstUser.id],
  );
  const [{ id }] = rows;
  const { fetch: connected } = db["rest"];
  const send = vi.spyOn(db["rest"], "fetch");
  const attempts: number[] = [];
  const loseConnection = (error: Error, times = Infinity) => {
    send.mockImplementation((input, init) => {
      attempts.push(Date.now());
      if (attempts.length > times) return connected!(input, init);
      return Promise.reject(error);
    });
  };
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  return {
    id,
    sql,
    send,
    attempts,
    loseConnection,
    deleteEntry: modules.pageInteractions.deleteFailedUrlInboxEntry,
    isStored: async () => {
      const stored = await sql.query(
        "select id from public.content_processing_requests where id = $1 and user_id = $2",
        [id, firstUser.id],
      );
      return stored.rows.length === 1;
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("deleteFailedUrlInboxEntry", () => {
  it("tries again after 500 ms and 1000 ms and deletes the stored row", async () => {
    const { id, attempts, loseConnection, deleteEntry, isStored } =
      await setup();
    loseConnection(new TypeError("Failed to fetch"), 2);
    const input = { id };
    const start = Date.now();
    const deletion = deleteEntry(input);
    input.id = crypto.randomUUID();

    await vi.advanceTimersByTimeAsync(499);
    expect(attempts).toEqual([start]);
    await vi.advanceTimersByTimeAsync(1);
    expect(attempts).toEqual([start, start + 500]);
    await vi.advanceTimersByTimeAsync(999);
    expect(attempts).toHaveLength(2);
    expect(await isStored()).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    await deletion;

    expect(await isStored()).toBe(false);
    expect(attempts).toEqual([start, start + 500, start + 1_500]);
    expect(vi.getTimerCount()).toBe(0);
  }, 30_000);

  it("fails after 2 retries and keeps the stored row", async () => {
    const { id, attempts, loseConnection, deleteEntry, isStored } =
      await setup();
    loseConnection(new TypeError("Failed to fetch"));
    const deletion = expect(deleteEntry({ id })).rejects.toMatchObject({
      message: expect.stringContaining("Failed to fetch"),
    });

    await vi.advanceTimersByTimeAsync(1_500);
    await deletion;
    expect(attempts).toHaveLength(3);
    expect(await isStored()).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  }, 30_000);

  it("does not try again after an abort", async () => {
    const { id, attempts, loseConnection, deleteEntry, isStored } =
      await setup();
    loseConnection(new DOMException("Aborted", "AbortError"));

    await expect(deleteEntry({ id })).rejects.toMatchObject({
      message: expect.stringContaining("Aborted"),
    });
    expect(attempts).toHaveLength(1);
    expect(await isStored()).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  }, 30_000);

  it("does not try again when the database refuses the delete", async () => {
    const consoleCalls = installExpectedConsoleCallTracker([
      { method: "error", messageIncludes: "Failed to fetch" },
    ]);
    onTestFinished(() => consoleCalls.restore());
    const { id, sql, send, deleteEntry, isStored } = await setup();
    // The message of a lost connection, but with a database error code.
    await sql.query(
      "create function public.refuse_delete() returns trigger language plpgsql as $$ begin raise exception 'Failed to fetch' using errcode = '23505'; end $$",
    );
    await sql.query(
      "create trigger refuse_delete before delete on public.content_processing_requests for each row execute function public.refuse_delete()",
    );
    onTestFinished(async () => {
      await sql.query("drop function public.refuse_delete() cascade");
    });

    await expect(deleteEntry({ id })).rejects.toMatchObject({
      code: "23505",
      message: "Failed to fetch",
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(await isStored()).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  }, 30_000);

  it("stops the wait and the later attempts when the caller aborts", async () => {
    const { id, attempts, loseConnection, deleteEntry, isStored } =
      await setup();
    loseConnection(new TypeError("Failed to fetch"));
    const caller = new AbortController();
    const deletion = deleteEntry({ id }, { signal: caller.signal }).catch(
      (error: unknown) => error,
    );

    await vi.advanceTimersByTimeAsync(250);
    expect(attempts).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(1);

    caller.abort(new Error("caller cancelled"));
    expect(await deletion).toBe(caller.signal.reason);
    expect(vi.getTimerCount()).toBe(0);
    expect(getEventListeners(caller.signal, "abort")).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(2_000);
    expect(attempts).toHaveLength(1);
    expect(await isStored()).toBe(true);
  }, 30_000);
});
