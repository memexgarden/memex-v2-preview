// Production limits the bench machine copies. Read-only from Railway on
// 2026-12-17 and 2026-12-18 (serviceInstanceLimits, memex-db settings).
// Change these when production changes; nothing else reads them.

export const BENCH_MACHINE_NAME = "memex-bench";
export const BENCH_MACHINE_DISTRO = "ubuntu:noble";
// OrbStack's per-machine disk limit.
export const BENCH_MACHINE_DISK = "32G";

// OrbStack forwards the machine's ports to the Mac's localhost; the offset
// keeps them clear of the local stack (gateway 54621, Postgres 54622,
// Qdrant 6633, public origin 8388).
export const BENCH_PORT_OFFSET = 300;

// Railway's private network: TCP connect from background-workers to memex-db
// took 0.8–1.1 ms (measured 2026-12-17). All services talk over loopback in
// the machine, and the delay on `lo` counts twice per round trip.
export const BENCH_NET_DELAY_MS = 0.5;

// Railway caps each volume at 3,000 IOPS.
export const BENCH_VOLUME_IOPS = 3000;

// Launcher service → the Railway service that runs it in production, with
// that service's limits. Services without an entry run without limits.
export const BENCH_SERVICE_LIMITS = {
  postgres: { railway: "memex-db", cpus: 24, memoryBytes: 24e9, volume: true },
  qdrant: {
    railway: "qdrant-search-eu",
    cpus: 6,
    memoryBytes: 12e9,
    volume: true,
  },
  core: { railway: "functions-always-on", cpus: 24, memoryBytes: 4e9 },
  workers: { railway: "background-workers", cpus: 8, memoryBytes: 24e9 },
  gateway: { railway: "memex-rest-gateway", cpus: 24, memoryBytes: 24e9 },
  rest: { railway: "memex-rest", cpus: 24, memoryBytes: 24e9 },
  realtime: { railway: "memex-realtime", cpus: 24, memoryBytes: 24e9 },
  "object-storage": {
    railway: "memex-storage-gateway",
    cpus: 24,
    memoryBytes: 24e9,
  },
  "provider-runtime": {
    railway: "provider-runtime",
    cpus: 24,
    memoryBytes: 24e9,
  },
};

// Production sets none of the launcher's MEMEX_PERF_* values except these,
// so the bench removes the rest and the services use their own defaults.
// Postgres: memex-db's settings; Railway services never sleep.
export const BENCH_PERFORMANCE_ENV = {
  MEMEX_PERF_PG_SHARED_BUFFERS_MB: "1536",
  MEMEX_PERF_PG_WORK_MEM_MB: "4",
  MEMEX_PERF_PG_MAINTENANCE_WORK_MEM_MB: "64",
  MEMEX_PERF_PG_MAX_CONNECTIONS: "100",
  MEMEX_PERF_PG_MAX_PARALLEL_WORKERS_PER_GATHER: "2",
  MEMEX_PERF_PG_JIT: "false",
  MEMEX_IDLE_SLEEP_MINUTES: "0",
  MEMEX_REALTIME_IDLE_SLEEP_MINUTES: "0",
};

// memex-db settings the launcher does not pass on its command line.
export const BENCH_POSTGRES_SYSTEM_SETTINGS = {
  effective_cache_size: "4GB",
  effective_io_concurrency: "1",
};
