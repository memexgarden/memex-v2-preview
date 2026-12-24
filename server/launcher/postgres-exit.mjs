import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { Effect } from "effect";
import { isPidAlive } from "./supervisor-common.mjs";

function readIfPresent(file) {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

/** How many processes use a System V shared memory segment (Linux table). */
function attachedProcesses(table, segmentId) {
  const [header, ...rows] = table
    .trim()
    .split("\n")
    .map((line) => line.trim().split(/\s+/));
  const row = rows.find(
    (cells) => cells[header.indexOf("shmid")] === segmentId,
  );
  return row ? Number(row[header.indexOf("nattch")]) : 0;
}

// Postgres deletes postmaster.pid as its last step. After a kill the file
// stays, and the child processes can live longer than the postmaster. Postgres
// refuses to start while one of them still uses the shared memory.
function previousPostgres(pgDataDir, sharedMemoryTable) {
  const lines = readIfPresent(path.join(pgDataDir, "postmaster.pid"))?.split(
    "\n",
  );
  if (!lines) return null;
  const pid = Number(lines[0]);
  // A restarted container can give this process the ID from an old file.
  // Postgres ignores the IDs of its parents too.
  if (![process.pid, process.ppid].includes(pid) && isPidAlive(pid)) {
    return `process ${pid}`;
  }
  const segmentId = lines[6]?.trim().split(/\s+/)[1];
  // macOS has no such table. There Postgres itself makes this check.
  if (!segmentId || !existsSync(sharedMemoryTable)) return null;
  const attached = attachedProcesses(
    readFileSync(sharedMemoryTable, "utf8"),
    segmentId,
  );
  return attached > 0
    ? `${attached} child process(es) of the ended process ${pid} (shared memory ${segmentId})`
    : null;
}

/** Waits until the Postgres that used this data directory has ended. */
export const waitForPostgresExit = Effect.fnUntraced(function* ({
  pgDataDir,
  timeoutMs = 60_000,
  sharedMemoryTable = "/proc/sysvipc/shm",
}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const previous = previousPostgres(pgDataDir, sharedMemoryTable);
    if (!previous) return;
    if (Date.now() >= deadline) {
      return yield* Effect.fail(
        new Error(
          `Cannot start Postgres: the previous one still uses ${pgDataDir} after ${timeoutMs / 1000} s: ${previous}. Stop it, then start again.`,
        ),
      );
    }
    yield* Effect.sleep(100);
  }
});
