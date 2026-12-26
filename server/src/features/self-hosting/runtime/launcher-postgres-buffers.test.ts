/**
 * Unit tests for local dev/test Postgres `shared_buffers` sizing:
 * local stacks default to `128MB`, explicit `MEMEX_PERF_PG_SHARED_BUFFERS_MB`
 * overrides (including bench-machine's `1536MB`) are honored, and non-local
 * modes keep their own defaults when unset.
 */
import path from "node:path";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_LOCAL_POSTGRES_SHARED_BUFFERS_MB,
  applyPostgresPerformanceArgs,
} from "../../../../launcher/postgres-performance.mjs";

const REPO_ROOT = path.resolve(__dirname, "../../../../..");

async function loadPerformanceModule() {
  const modPath = path.join(REPO_ROOT, "server/launcher/performance.mjs");
  const mod = (await import(/* @vite-ignore */ modPath)) as {
    buildPostgresPerformanceArgs: (
      baseArgs: string[],
      config: { mode: string; env?: Record<string, string | undefined> },
    ) => Effect.Effect<string[], unknown>;
  };
  return {
    buildPostgresPerformanceArgs: (
      baseArgs: string[],
      config: { mode: string; env?: Record<string, string | undefined> },
    ) => Effect.runPromise(mod.buildPostgresPerformanceArgs(baseArgs, config)),
  };
}

async function loadBenchProfileModule() {
  const modPath = path.join(
    REPO_ROOT,
    "server/launcher/bench-machine-profile.mjs",
  );
  return (await import(/* @vite-ignore */ modPath)) as {
    BENCH_PERFORMANCE_ENV: Record<string, string>;
  };
}

function getPostgresConfigValue(args: string[], key: string): string | null {
  const prefix = `${key}=`;
  for (let i = 0; i < args.length - 1; i += 1) {
    if (args[i] === "-c" && args[i + 1]?.startsWith(prefix)) {
      return args[i + 1].slice(prefix.length);
    }
  }
  return null;
}

describe("local Postgres shared_buffers default", () => {
  it("defaults local dev/test Postgres shared_buffers to 128MB", async () => {
    expect(DEFAULT_LOCAL_POSTGRES_SHARED_BUFFERS_MB).toBe(128);

    const directArgs = applyPostgresPerformanceArgs(["-D", "/tmp/pgdata"], {
      env: {},
      values: {},
      mode: "local",
    });
    expect(getPostgresConfigValue(directArgs, "shared_buffers")).toBe("128MB");

    const { buildPostgresPerformanceArgs } = await loadPerformanceModule();
    const localArgs = await buildPostgresPerformanceArgs(
      ["-D", "/tmp/pgdata", "-c", "jit=off"],
      { mode: "local", env: {} },
    );
    expect(getPostgresConfigValue(localArgs, "shared_buffers")).toBe("128MB");
  });

  it("honors explicit MEMEX_PERF_PG_SHARED_BUFFERS_MB overrides in local and bench profiles", async () => {
    const { buildPostgresPerformanceArgs } = await loadPerformanceModule();
    const { BENCH_PERFORMANCE_ENV } = await loadBenchProfileModule();

    const localOverride = await buildPostgresPerformanceArgs(
      ["-D", "/tmp/pgdata"],
      {
        mode: "local",
        env: { MEMEX_PERF_PG_SHARED_BUFFERS_MB: "1536" },
      },
    );
    expect(getPostgresConfigValue(localOverride, "shared_buffers")).toBe(
      "1536MB",
    );

    const localSmallOverride = await buildPostgresPerformanceArgs(
      ["-D", "/tmp/pgdata", "-c", "shared_buffers=128MB"],
      {
        mode: "local",
        env: { MEMEX_PERF_PG_SHARED_BUFFERS_MB: "64" },
      },
    );
    expect(getPostgresConfigValue(localSmallOverride, "shared_buffers")).toBe(
      "64MB",
    );

    const benchArgs = await buildPostgresPerformanceArgs(
      ["-D", "/tmp/pgdata"],
      {
        mode: "self-hosted",
        env: BENCH_PERFORMANCE_ENV,
      },
    );
    expect(getPostgresConfigValue(benchArgs, "shared_buffers")).toBe("1536MB");
  });

  it("does not inject the local 128MB default for self-hosted or railway modes when unset", async () => {
    const { buildPostgresPerformanceArgs } = await loadPerformanceModule();

    const selfHostedArgs = await buildPostgresPerformanceArgs(
      ["-D", "/tmp/pgdata"],
      { mode: "self-hosted", env: {} },
    );
    expect(getPostgresConfigValue(selfHostedArgs, "shared_buffers")).toBeNull();

    const railwayArgs = await buildPostgresPerformanceArgs(
      ["-D", "/tmp/pgdata"],
      { mode: "railway", env: {} },
    );
    expect(getPostgresConfigValue(railwayArgs, "shared_buffers")).toBeNull();
  });
});
