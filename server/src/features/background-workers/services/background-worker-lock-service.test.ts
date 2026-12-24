import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { attempt } from "../../core/utils/attempt";
import {
  BackgroundWorkerLockService,
  type AdvisoryLockClient,
} from "./background-worker-lock-service";

function setUp(options: { acquired: boolean; endError?: Error }) {
  const calls: string[] = [];
  const clientErrors: Error[] = [];
  const createClient = (): AdvisoryLockClient => ({
    on: () => calls.push("on"),
    connect: async () => calls.push("connect"),
    query: async (_sql, values) => {
      calls.push(`lock ${String(values?.[0])}`);
      return { rows: [{ acquired: options.acquired }] };
    },
    end: async () => {
      calls.push("end");
      if (options.endError) throw options.endError;
    },
  });
  const service = new BackgroundWorkerLockService({ createClient });
  const run = (job: () => Promise<string>) =>
    Effect.runPromise(
      service.runExclusive({
        lockName: "sweep",
        onClientError: (error) => clientErrors.push(error),
        job: attempt(() => {
          calls.push("job");
          return job();
        }),
      }),
    );
  return { run, calls, clientErrors };
}

describe("BackgroundWorkerLockService", () => {
  it("runs the job inside the session that holds the lock", async () => {
    const { run, calls } = setUp({ acquired: true });
    expect(await run(async () => "done")).toEqual({
      acquired: true,
      result: "done",
    });
    expect(calls).toEqual(["on", "connect", "lock sweep", "job", "end"]);
  });

  it("skips the job when another replica holds the lock", async () => {
    const { run, calls } = setUp({ acquired: false });
    expect(await run(async () => "done")).toEqual({ acquired: false });
    expect(calls).toEqual(["on", "connect", "lock sweep", "end"]);
  });

  it("ends the session after a failed job, and reports a failed end", async () => {
    const endError = new Error("connection lost");
    const { run, calls, clientErrors } = setUp({ acquired: true, endError });
    await expect(
      run(async () => {
        throw new Error("job failed");
      }),
    ).rejects.toThrow("job failed");
    expect(calls.at(-1)).toBe("end");
    expect(clientErrors).toEqual([endError]);
  });
});
