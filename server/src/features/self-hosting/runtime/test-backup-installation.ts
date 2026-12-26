import { execFile } from "node:child_process";
import {
  access,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { onTestFinished, vi } from "vitest";

export const selfHosting = fileURLToPath(
  new URL("../../../../../client/touchpoints/self-hosting", import.meta.url),
);
export const execute = promisify(execFile);
export const RUNNER_TEST_TIMEOUT_MS = 30_000;
export const copyName = (backupId: string) => `${backupId}.tar.gz.enc`;

/**
 * Does the work of a database program. The first run that finds the file
 * `hold-…` renames it, and waits until the test removes it. Two operations that
 * use the database at the same time leave a line in `overlaps`.
 */
const databaseProgram = (name: string, work: string) => `#!/bin/sh
folder=$(dirname "$0")
echo ${name} >> "$folder/calls"
mkdir "$folder/running" 2>/dev/null || echo ${name} >> "$folder/overlaps"
if mv "$folder/hold-${name}" "$folder/holding-${name}" 2>/dev/null; then
  while [ -e "$folder/holding-${name}" ]; do sleep 0.05; done
fi
${work}
status=$?
rmdir "$folder/running" 2>/dev/null
exit $status
`;

/** For tests that never read a backup. Its folder must still be there. */
const SMALL_DUMP = `
while [ "$1" != "--file" ]; do shift; done
echo dump > "$2"`;

/** An installation that saves its backups in a folder and keeps two of them. */
export async function createInstallation(
  database: {
    programs?: Record<string, string>;
    env?: Record<string, string>;
  } = {},
) {
  const root = await mkdtemp(path.join(tmpdir(), "memex-backup-runner-"));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const state = path.join(root, "state");
  const backups = path.join(state, "backups");
  const operations = path.join(state, "operations");
  const copies = path.join(root, "copies");
  const programs = path.join(root, "programs");
  await Promise.all(
    [backups, operations, copies, programs].map((folder) =>
      mkdir(folder, { recursive: true }),
    ),
  );
  const work = database.programs
    ? Object.entries(database.programs).map(
        ([name, program]) => [name, `'${program}' "$@"`] as const,
      )
    : [["pg_dump", SMALL_DUMP] as const];
  for (const [name, command] of work) {
    await writeFile(path.join(programs, name), databaseProgram(name, command), {
      mode: 0o755,
    });
  }
  await writeFile(
    path.join(state, "backup-settings.json"),
    JSON.stringify({ mode: "folder", folder: copies }),
  );
  await writeFile(path.join(state, "backup-recovery-key"), "recovery\n");

  const list = async (folder: string) => (await readdir(folder)).toSorted();
  const readLines = async (name: string) => {
    const text = await readFile(path.join(programs, name), "utf8").catch(
      () => "",
    );
    return text.split("\n").filter(Boolean);
  };
  return {
    root,
    state,
    backups,
    operations,
    copies,
    list,
    run: (
      command: string,
      options: {
        args?: string[];
        env?: Record<string, string>;
        runner?: string;
      } = {},
    ) =>
      execute(
        process.execPath,
        [
          options.runner ?? path.join(selfHosting, "ops/runner.mjs"),
          command,
          ...(options.args ?? []),
        ],
        {
          env: {
            PATH: `${programs}:${process.env.PATH}`,
            MEMEX_MANAGED_DEPLOYMENT: "true",
            MEMEX_BACKUP_RETENTION_COUNT: "2",
            MEMEX_OPERATION_HISTORY_RETENTION_COUNT: "20",
            MEMEX_INSTALL_DIR: root,
            MEMEX_HOME: root,
            MEMEX_STATE_ROOT: state,
            ...database.env,
            ...options.env,
          },
          timeout: 20_000,
        },
      ),
    /** Holds the next run of a database program. */
    hold: async (name: "pg_dump" | "pg_restore") => {
      const holding = path.join(programs, `holding-${name}`);
      await writeFile(path.join(programs, `hold-${name}`), "");
      return {
        started: () => vi.waitFor(() => access(holding), 10_000),
        release: () => rm(holding),
      };
    },
    readDatabaseCalls: () => readLines("calls"),
    readOverlaps: () => readLines("overlaps"),
    readLastBackup: async (): Promise<{ backupId: string; reason: string }> =>
      JSON.parse(await readFile(path.join(state, "last-backup.json"), "utf8")),
  };
}

export const WAITING = "Waiting for another operation to end";

/** Waits until a started command says that another operation has its turn. */
export const waitsForTurn = (command: ReturnType<typeof execute>) =>
  prints(command, WAITING);

export async function prints(
  command: ReturnType<typeof execute>,
  text: string,
) {
  let output = "";
  command.child.stdout?.on("data", (chunk) => (output += chunk));
  await vi.waitFor(() => {
    if (!output.includes(text)) throw new Error(`Not yet: ${output}`);
  }, 10_000);
}
