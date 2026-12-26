import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { vi } from "vitest";
import { getFreePort } from "../../../../../testing/e2e/pglite/free-port";
import { REPO_ROOT } from "./test-core-modules";

const run = promisify(execFile);
const HOST = "127.0.0.1";

/** Finds a program in the PostgreSQL that the test namespace uses. */
async function findProgram(name: string): Promise<string> {
  const namespace = process.env.MEMEX_TEST_NAMESPACE?.trim() || "backend";
  const info = path.join(REPO_ROOT, ".cache/e2e", namespace, "namespace.json");
  const cacheDir = await readFile(info, "utf8").then(
    (text) => JSON.parse(text).cacheDir,
    () => path.join(REPO_ROOT, ".cache/native-backend/programs"),
  );
  const services = path.join(REPO_ROOT, "server/launcher/services.mjs");
  const { resolveInstalledBinaries } = await import(services);
  const { resolveBin } = await resolveInstalledBinaries({ cacheDir });
  return await resolveBin("postgres", name);
}

/** Starts an empty PostgreSQL server that only the calling test file uses. */
export async function startPostgres() {
  const [initdb, postgres, psql, pgDump, pgRestore] = await Promise.all(
    ["initdb", "postgres", "psql", "pg_dump", "pg_restore"].map(findProgram),
  );
  const folder = await mkdtemp(path.join(tmpdir(), "memex-postgres-"));
  const data = path.join(folder, "data");
  await run(initdb!, [
    `--pgdata=${data}`,
    "--username=postgres",
    "--auth=trust",
    "--encoding=UTF8",
    "--locale=C",
  ]);
  const port = await getFreePort();
  const server = spawn(
    postgres!,
    [
      "-D",
      data,
      `--port=${port}`,
      `--listen_addresses=${HOST}`,
      "--unix_socket_directories=",
    ],
    { stdio: "ignore" },
  );
  const stopped = once(server, "exit");
  const query = async (database: string, sql: string) => {
    const { stdout } = await run(psql!, [
      "--no-psqlrc",
      "--no-align",
      "--tuples-only",
      "--set=ON_ERROR_STOP=1",
      `--host=${HOST}`,
      `--port=${port}`,
      "--username=postgres",
      `--dbname=${database}`,
      `--command=${sql}`,
    ]);
    return stdout.trim();
  };
  const stop = async () => {
    server.kill("SIGINT");
    await stopped;
    await rm(folder, { recursive: true, force: true });
  };
  try {
    await vi.waitFor(() => query("postgres", "SELECT 1"), 20_000);
  } catch (error) {
    await stop();
    throw error;
  }
  return {
    programs: { psql: psql!, pg_dump: pgDump!, pg_restore: pgRestore! },
    stop,
    query: (sql: string) => query("postgres", sql),
    async createDatabase() {
      const name = `memex_${randomUUID().replaceAll("-", "")}`;
      await query("postgres", `CREATE DATABASE ${name}`);
      return {
        query: (sql: string) => query(name, sql),
        env: {
          POSTGRES_HOST: HOST,
          POSTGRES_PORT: String(port),
          POSTGRES_DB: name,
        },
      };
    },
  };
}
