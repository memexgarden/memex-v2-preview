import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, realpath } from "node:fs/promises";
import path from "node:path";
import { Effect } from "effect";
import { z } from "zod";
import type { InstanceBackupUpdate } from "@app/common/features/self-hosting/utils/backup-settings";
import {
  replaceEnvFile,
  replaceFile,
  waitForEnvFile,
} from "../../../../../client/touchpoints/self-hosting/ops/env-file.mjs";
import {
  parseEnvFile,
  updateEnvironment,
} from "../../../../launcher/storage-environment.mjs";
import type { BackendDatabaseClient } from "../../core/database/database";
import { attempt, attemptSync } from "../../core/utils/attempt";
import { readPostgrestOrDieEffect } from "../../core/storage/backend-read-query";
import {
  EMBEDDED_CHUNK_ROLES_BY_TYPE,
  UNEMBEDDED_CHUNK_ROLES,
} from "../../search/types";

const CHUNK_ROLE_PARAMS = {
  p_skipped_roles: [...UNEMBEDDED_CHUNK_ROLES],
  p_embedded_roles_by_type: EMBEDDED_CHUNK_ROLES_BY_TYPE,
};

// setup/server.mjs, the setup server of earlier installs, wrote the same field.
const pendingSetupSchema = z.object({
  awaitingFeatures: z.literal(true),
});

function isMissingFile(error: unknown): boolean {
  return (
    !!error &&
    typeof error === "object" &&
    "code" in error &&
    error.code === "ENOENT"
  );
}

const replaceFileEffect = (filePath: string, contents: string) =>
  attempt(() => replaceFile(filePath, contents)).pipe(Effect.uninterruptible);

type Environment = Record<string, string | undefined>;

function takeEnvFileTurn(
  filePath: string,
): Effect.Effect<() => Promise<void>, unknown> {
  return attempt((signal) => {
    const turn = waitForEnvFile({ filePath, log: () => undefined, signal });
    // The turn can start while its caller stops, and then nobody ends it.
    signal.addEventListener("abort", () => {
      void turn.then(
        (endTurn) => endTurn(),
        () => undefined,
      );
    });
    return turn;
  });
}

export function updateEnvFile(
  envPath: string,
  getValues: (current: Environment) => Record<string, string>,
): Effect.Effect<{ changed: boolean; environment: Environment }, unknown> {
  return Effect.gen(function* () {
    // A rename would replace a link and leave the real file as it was.
    const filePath = yield* attempt(() => realpath(envPath));
    const change = Effect.gen(function* () {
      const source = yield* attempt(() => readFile(filePath, "utf8"));
      const updated = yield* attemptSync(() =>
        updateEnvironment(source, getValues(parseEnvFile(source))),
      );
      const environment = yield* attemptSync(() => parseEnvFile(updated));
      const changed = updated !== source;
      if (changed) {
        yield* attempt(() => replaceEnvFile(filePath, updated));
      }
      return { changed, environment };
    });
    return yield* Effect.uninterruptibleMask((restore) =>
      Effect.flatMap(restore(takeEnvFileTurn(filePath)), (endTurn) =>
        Effect.ensuring(change, Effect.promise(endTurn)),
      ),
    );
  });
}

const BACKUP_REQUEST_PREFIX = "backup-request-";

function readJsonEffect<T>(filename: string): Effect.Effect<T | null, unknown> {
  return Effect.gen(function* () {
    const raw = yield* Effect.tryPromise({
      try: () => readFile(filename, "utf8"),
      catch: (error) => error,
    }).pipe(
      Effect.catch((error) =>
        isMissingFile(error) ? Effect.succeed(null) : Effect.fail(error),
      ),
    );
    if (raw === null) return null;
    return yield* Effect.try({
      try: () => JSON.parse(raw) as T,
      catch: (error) => error,
    });
  });
}

function writeJsonFileEffect(
  filename: string,
  value: unknown,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    yield* Effect.tryPromise({
      try: () => mkdir(path.dirname(filename), { recursive: true }),
      catch: (error) => error,
    });
    const serialized = yield* attemptSync(
      () => `${JSON.stringify(value, null, 2)}\n`,
    );
    yield* replaceFileEffect(filename, serialized);
  });
}

// The instance env file, setup marker, search backfill queries, and backup files.
export class InstanceSetupStorage {
  private readonly markerPath: string;
  private readonly legacyMarkerPath: string;
  private readonly backupSettingsPath: string;
  private readonly operationsDirectory: string;

  constructor(
    private readonly deps: {
      stateRoot: string;
      envPath: string | undefined;
      database: BackendDatabaseClient;
      operationsDirectory?: string;
    },
  ) {
    const { stateRoot } = deps;
    this.markerPath = path.join(stateRoot, "instance-setup.json");
    this.legacyMarkerPath = path.join(stateRoot, ".memex-setup-complete.json");
    this.backupSettingsPath = path.join(stateRoot, "backup-settings.json");
    this.operationsDirectory =
      deps.operationsDirectory ?? path.join(stateRoot, "operations");
  }

  get canWriteEnvironment(): boolean {
    return !!this.deps.envPath;
  }

  // An install without a marker is older than this step, so it is not pending:
  // the step would replace the provider settings it already has.
  isInstanceSetupPending(): Effect.Effect<boolean, unknown> {
    return Effect.gen({ self: this }, function* () {
      const marker =
        (yield* readJsonEffect(this.markerPath)) ??
        (yield* readJsonEffect(this.legacyMarkerPath));
      return pendingSetupSchema.safeParse(marker).success;
    });
  }

  writeInstanceSetupPending(): Effect.Effect<void, unknown> {
    return writeJsonFileEffect(this.markerPath, { awaitingFeatures: true });
  }

  writeInstanceSetupComplete(adminEmail: string): Effect.Effect<void, unknown> {
    return Effect.suspend(() =>
      writeJsonFileEffect(this.markerPath, {
        completedAt: new Date().toISOString(),
        adminEmail,
      }),
    );
  }

  private requireEnvPath(): Effect.Effect<string, Error> {
    return this.deps.envPath
      ? Effect.succeed(this.deps.envPath)
      : Effect.fail(new Error("This deployment has no writable env file"));
  }

  readEnvironment(): Effect.Effect<Environment, unknown> {
    return Effect.gen({ self: this }, function* () {
      const envPath = yield* this.requireEnvPath();
      const source = yield* attempt(() => readFile(envPath, "utf8"));
      return yield* attemptSync(() => parseEnvFile(source));
    });
  }

  hasEnvironmentValue(names: string[]): Effect.Effect<boolean, unknown> {
    return Effect.map(this.readEnvironment(), (values) =>
      names.some((name) => values[name]?.trim()),
    );
  }

  /** Writes the values and reports whether the file changed. */
  updateEnvironment(
    getValues: (current: Environment) => Record<string, string>,
  ): Effect.Effect<boolean, unknown> {
    return Effect.gen({ self: this }, function* () {
      const envPath = yield* this.requireEnvPath();
      return (yield* updateEnvFile(envPath, getValues)).changed;
    });
  }

  countUnembeddedContent(includeUnreadPdfs: boolean): Effect.Effect<number> {
    return readPostgrestOrDieEffect((signal) =>
      this.deps.database
        .rpc("count_unembedded_content", {
          ...CHUNK_ROLE_PARAMS,
          p_include_unread_pdfs: includeUnreadPdfs,
        })
        .abortSignal(signal),
    );
  }

  /** Returns how many chunks it queued, at most `limit`. */
  queueUnembeddedChunks(limit: number): Effect.Effect<number> {
    return Effect.gen({ self: this }, function* () {
      const { data, error } = yield* Effect.promise(() =>
        this.deps.database.rpc("queue_unembedded_search_chunks", {
          ...CHUNK_ROLE_PARAMS,
          p_limit: limit,
        }),
      );
      if (error) return yield* Effect.die(error);
      return data;
    });
  }

  /** PDFs whose pages were never read; returns how many pages it queued. */
  queueUnreadPdfPages(): Effect.Effect<number> {
    return Effect.gen({ self: this }, function* () {
      const { data, error } = yield* Effect.promise(() =>
        this.deps.database.rpc("queue_unread_pdf_pages"),
      );
      if (error) return yield* Effect.die(error);
      return data;
    });
  }

  readBackupSettings(): Effect.Effect<InstanceBackupUpdate | null, unknown> {
    return readJsonEffect<InstanceBackupUpdate>(this.backupSettingsPath);
  }

  saveBackupSettings(
    settings: InstanceBackupUpdate,
  ): Effect.Effect<void, unknown> {
    return writeJsonFileEffect(this.backupSettingsPath, settings);
  }

  /** The runner picks the request up from the operations folder. */
  queueBackupRequest(request: {
    reason: "manual" | "scheduled";
    instanceId: string;
  }): Effect.Effect<{ requestId: string }, unknown> {
    return Effect.gen({ self: this }, function* () {
      const requestId = randomUUID();
      yield* writeJsonFileEffect(
        path.join(
          this.operationsDirectory,
          `${BACKUP_REQUEST_PREFIX}${requestId}.json`,
        ),
        {
          requestId,
          operation: "backup",
          reason: request.reason,
          instanceId: request.instanceId,
          requestedAt: new Date().toISOString(),
        },
      );
      return { requestId };
    });
  }

  hasPendingBackupRequest(): Effect.Effect<boolean, unknown> {
    return Effect.gen({ self: this }, function* () {
      const entries = yield* Effect.tryPromise({
        try: () => readdir(this.operationsDirectory),
        catch: (error) => error,
      }).pipe(Effect.catch(() => Effect.succeed([] as string[])));
      return entries.some(
        (entry) =>
          entry.startsWith(BACKUP_REQUEST_PREFIX) && entry.endsWith(".json"),
      );
    });
  }

  readLastBackupCompletedAt(): Effect.Effect<string | null, unknown> {
    return Effect.gen({ self: this }, function* () {
      const last = yield* readJsonEffect<{ completedAt?: string }>(
        path.join(this.deps.stateRoot, "last-backup.json"),
      );
      return last?.completedAt ?? null;
    });
  }

  /** Newest first; a run that has not finished has no metadata yet. */
  listCompletedBackups(): Effect.Effect<string[], unknown> {
    return Effect.gen({ self: this }, function* () {
      const directory = path.join(this.deps.stateRoot, "backups");
      const entries = yield* Effect.tryPromise({
        try: () => readdir(directory, { withFileTypes: true }),
        catch: (error) => error,
      }).pipe(Effect.catch(() => Effect.succeed([])));
      const completed = yield* Effect.all(
        entries
          .filter((entry) => entry.isDirectory())
          .map(({ name }) =>
            Effect.map(
              readJsonEffect(path.join(directory, name, "metadata.json")),
              (metadata) => (metadata ? [name] : []),
            ),
          ),
        { concurrency: "unbounded" },
      );
      return completed.flat().toSorted().toReversed();
    });
  }

  readBackupRecoveryKeyFile(filename?: string): Effect.Effect<string, unknown> {
    return Effect.tryPromise({
      try: () =>
        readFile(
          filename || path.join(this.deps.stateRoot, "backup-recovery-key"),
          "utf8",
        ),
      catch: (error) => error,
    });
  }
}
