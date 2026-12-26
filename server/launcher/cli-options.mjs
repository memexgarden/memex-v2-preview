import process from "node:process";

export const VALUE_FLAGS = new Set([
  "port-offset",
  "home",
  "cache-dir",
  "data-dir",
  "state-dir",
  "mode",
  "env-file",
  "lines",
  "unit-dir",
  "output-dir",
  "user",
  "group",
  "node-bin",
  "repo-root",
  "compose-dir",
  "target-env-file",
  "source-db-url",
  "source-s3-endpoint",
  "source-s3-region",
  "source-s3-bucket",
  "source-s3-access-key-id",
  "source-s3-secret-access-key",
  "type",
  "exec-plan-fd",
  "exec-pid",
]);

export function parseArgs(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) {
      positionals.push(arg);
      continue;
    }
    const eq = arg.indexOf("=");
    if (eq !== -1) {
      flags[arg.slice(2, eq)] = arg.slice(eq + 1);
    } else {
      const name = arg.slice(2);
      const next = argv[i + 1];
      if (VALUE_FLAGS.has(name) && next !== undefined) {
        flags[name] = next;
        i += 1;
      } else {
        flags[name] = true;
      }
    }
  }
  return { positionals, flags };
}

export function printHelp() {
  process.stdout.write(`Memex Native Launcher (no Docker)

Usage:
  node server/launcher/cli.mjs <command> [targets...] [options]
  /bin/sh server/launcher/exec.sh <service> [options]

Commands:
  up                               Install (if needed), prepare, and start all local services
  down [service|all]               Stop running services while keeping persistent data
  reset                            Reset ONLY the local launcher Postgres DB, reseed, and restart
  functions                        Watch local function config/bundles, restart on change, and stream logs
  install [program|node-deps|all]  Download/verify pinned programs (and frozen prod Node deps in self-hosted mode)
  setup                            Provision per-service credentials via the Railway API (railway mode)
  prepare                          Init Postgres, run Realtime prepare, migrations, and local seed
  start [service|all]              Start services in dependency order and wait for health checks
  exec <service>                   Resolve service config and emit exec handoff plan (invoke via server/launcher/exec.sh)
  stop [service|all]               Gracefully stop running services in reverse order
  status                           Show process state, PID, port, and health of every service
  logs <service>                   Print or follow (--follow) a service log
  env                              Print non-secret ports/endpoints and paths (JSON)
  manifest                         Print the resolved platform manifest (JSON)
  systemd <render|install>         Render or install systemd units for self-hosted VPS mode
  backup <run|loop|config>         Run cloud-only pgBackRest backups (railway/self-hosted)
  migrate-from-compose             Migrate a Docker Compose install to the native launcher

Options:
  --mode <local|self-hosted|railway>   Runtime mode (default: local)
  --home <dir>                         Launcher home directory (default: .cache/native-backend)
  --repo-root <dir>                    Repo or unpacked release root directory
  --cache-dir <dir>                    Program binary cache directory
  --data-dir <dir>                     Persistent data directory (Postgres, Qdrant, provider state)
  --state-dir <dir>                    Runtime state directory (credentials, PIDs, logs)
  --env-file <path>                    Optional .env file to load
  --port-offset <N>                    Add N to all default service ports (e.g. --port-offset 100)
  --foreground                         Keep process(es) in foreground (for Railway / systemd)
  --no-deps                            Start requested services without ordering them by dependency
  --service-env-only                   Railway: take every setting from the service's own variables
  --force                              Re-download and re-unpack on install
  --no-optional                        Skip optional tools (ffmpeg, muse) on install all
  --node-deps                          Also install frozen self-hosted production Node dependencies
  --skip-node-deps                     Skip frozen self-hosted production Node dependencies during install
  --no-seed / --skip-seed              Skip local development SQL/catalog seeding on prepare
  --no-demo-search                     Leave the landing demo items out of the search index on up / reset
  --skip-realtime                      Skip Realtime schema/seed preparation on prepare
  --skip-functions-build               Skip local functions and Node runtime bundle preparation
  --follow                             Follow log output for logs command
  --json                               JSON output for status / migrate-from-compose
  --output-dir <dir>                   Write rendered systemd units to <dir> instead of stdout
  --unit-dir <dir>                     Target systemd unit directory (default: /etc/systemd/system)
  --user <user> / --group <group>      Unix user/group for rendered systemd units (default: memex)
  --compose-dir <dir>                  Source Docker Compose directory for migrate-from-compose
  --skip-compose-down                  Do not run docker compose down after migration
  --skip-deploys                       Do not trigger service redeploys after setup writes variables
`);
}
