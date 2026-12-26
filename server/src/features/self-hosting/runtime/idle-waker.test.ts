import { Effect } from "effect";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { startIdleWaker, type StartIdleWakerOptions } from "./idle-waker";

function start(
  params: Partial<StartIdleWakerOptions> & { dueSql?: string[] } = {},
) {
  const wakes: string[] = [];
  const errors: string[] = [];
  const waker = startIdleWaker({
    workersWakeUrl: "http://workers.test/ping",
    schedules: [],
    startupChecks: [],
    isDue: (sql) => Effect.succeed(params.dueSql?.includes(sql) ?? false),
    logger: { info() {}, warn() {}, error() {} } as never,
    captureError: (_error, { context }) => void errors.push(context),
    fetchImpl: async (url) => {
      wakes.push(String(url));
      // Starting workers answer 503, and that is a successful wake.
      return new Response(null, { status: 503 });
    },
    ...params,
  });
  onTestFinished(() => waker.stop());
  return { wakes, errors };
}

const checks = (resume: () => Promise<void>) => [
  { name: "saves", onlyIfSql: "saves", resume },
  { name: "pdfs", onlyIfSql: "pdfs" },
  { name: "entities", onlyIfSql: "entities" },
];

describe("the idle waker", () => {
  it("wakes nothing when a stopped process left no work", async () => {
    const resume = vi.fn(async () => {});
    const checked: string[] = [];
    const { wakes } = start({
      startupChecks: checks(resume),
      isDue: (sql) =>
        Effect.sync(() => {
          checked.push(sql);
          return false;
        }),
    });
    await vi.waitFor(() => expect(checked).toHaveLength(3));

    expect(wakes).toEqual([]);
    expect(resume).not.toHaveBeenCalled();
  });

  it("wakes the workers once for all their work and resumes saves itself", async () => {
    const resume = vi.fn(async () => {});
    const { wakes } = start({
      startupChecks: checks(resume),
      dueSql: ["saves", "pdfs", "entities"],
    });

    await vi.waitFor(() => expect(wakes).toHaveLength(1));
    expect(resume).toHaveBeenCalledTimes(1);
  });

  it("still wakes the workers when saves cannot resume", async () => {
    const { wakes, errors } = start({
      startupChecks: checks(() => Promise.reject(new Error("no bundle"))),
      dueSql: ["saves", "pdfs"],
    });

    await vi.waitFor(() => expect(wakes).toHaveLength(1));
    expect(errors).toEqual(["self-hosting:idle-waker:resume"]);
  });

  it("wakes at each slot of a schedule only for due work", async () => {
    let isDue = true;
    const { wakes } = start({
      schedules: [{ name: "x-sync", intervalMs: 40, onlyIfSql: "x" }],
      isDue: () => Effect.sync(() => isDue),
    });
    await vi.waitFor(() => expect(wakes.length).toBeGreaterThanOrEqual(2));

    isDue = false;
    await new Promise((resolve) => setTimeout(resolve, 60));
    const count = wakes.length;
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(wakes).toHaveLength(count);
  });
});
