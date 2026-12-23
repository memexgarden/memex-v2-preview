import {
  mkdir,
  readFile,
  readdir,
  rename,
  stat,
  writeFile,
} from "node:fs/promises";
import type { Stats } from "node:fs";
import path from "node:path";
import { Effect, Semaphore } from "effect";
import { z } from "zod";
import {
  memexPerformanceSettingsDocumentSchema,
  memexPerformanceSettingValueSchema,
  type MemexPerformanceOperationResult,
  type MemexPerformancePendingRequest,
  type MemexPerformanceSettingsDocument,
  type MemexPerformanceSettingValue,
} from "@app/common/features/self-hosting/utils/performance";

const PERFORMANCE_REQUEST_PREFIX = "performance-request-";

const performanceOperationRequestSchema = z.object({
  requestId: z.string().min(1),
  operation: z.literal("performance"),
  instanceId: z.string().min(1),
  requestedAt: z.string().datetime(),
  values: z.record(z.string(), memexPerformanceSettingValueSchema),
  changedSettingIds: z.array(z.string().min(1)),
  restartServices: z.array(z.string().min(1)),
});

type PerformanceOperationRequestDocument = z.infer<
  typeof performanceOperationRequestSchema
>;

const operationErrorSchema = z.object({
  failedAt: z.string().datetime().optional(),
  error: z.string().min(1).optional(),
});

function isEnoent(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === "object" &&
    "code" in error &&
    error.code === "ENOENT"
  );
}

function readText(filePath: string): Effect.Effect<string, unknown> {
  return Effect.tryPromise({
    try: (signal) => readFile(filePath, { encoding: "utf8", signal }),
    catch: (error) => error,
  });
}

function parseJson<T>(
  raw: string,
  parse: (value: unknown) => T,
): Effect.Effect<T, unknown> {
  return Effect.try({
    try: () => parse(JSON.parse(raw)),
    catch: (error) => error,
  });
}

function readStat(filePath: string): Effect.Effect<Stats | null> {
  return Effect.tryPromise({
    try: () => stat(filePath),
    catch: (error) => error,
  }).pipe(Effect.catch(() => Effect.succeed(null)));
}

function writeJsonAtomically(
  filePath: string,
  payload: unknown,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    yield* Effect.tryPromise({
      try: () => mkdir(path.dirname(filePath), { recursive: true }),
      catch: (error) => error,
    });
    const temporaryPath = `${filePath}.tmp`;
    yield* Effect.tryPromise({
      try: () =>
        writeFile(temporaryPath, `${JSON.stringify(payload, null, 2)}\n`, {
          mode: 0o600,
        }),
      catch: (error) => error,
    });
    yield* Effect.tryPromise({
      try: () => rename(temporaryPath, filePath),
      catch: (error) => error,
    });
  });
}

function extractRequestIdFromFilename(filename: string): string {
  return filename
    .replace(/^performance-request-/, "")
    .replace(/(\.json)?\.(complete|failed)$/, "")
    .replace(/\.json$/, "");
}

export class PerformanceSettingsStorage {
  private readonly writes = Semaphore.makeUnsafe(1);

  constructor(
    private readonly deps: {
      settingsFilePath: string;
      operationsDirectory: string;
    },
  ) {}

  readCurrentSettings(): Effect.Effect<
    MemexPerformanceSettingsDocument | null,
    unknown
  > {
    return Effect.gen({ self: this }, function* () {
      const raw = yield* readText(this.deps.settingsFilePath).pipe(
        Effect.catch((error) =>
          isEnoent(error) ? Effect.succeed(null) : Effect.fail(error),
        ),
      );
      if (raw === null) return null;
      return yield* parseJson(raw, (value) =>
        memexPerformanceSettingsDocumentSchema.parse(value),
      );
    });
  }

  listOperationEntries(): Effect.Effect<string[], unknown> {
    return Effect.tryPromise({
      try: () => readdir(this.deps.operationsDirectory),
      catch: (error) => error,
    }).pipe(
      Effect.catch((error) =>
        isEnoent(error) ? Effect.succeed<string[]>([]) : Effect.fail(error),
      ),
    );
  }

  findPendingFilenames(): Effect.Effect<string[], unknown> {
    return Effect.map(this.listOperationEntries(), (entries) =>
      entries
        .filter(
          (entry) =>
            entry.startsWith(PERFORMANCE_REQUEST_PREFIX) &&
            entry.endsWith(".json"),
        )
        .sort(),
    );
  }

  readPendingRequest(): Effect.Effect<
    MemexPerformancePendingRequest | null,
    unknown
  > {
    return Effect.gen({ self: this }, function* () {
      const filename = (yield* this.findPendingFilenames()).at(-1);
      if (!filename) return null;

      const filePath = path.join(this.deps.operationsDirectory, filename);
      return yield* readText(filePath).pipe(
        Effect.flatMap((raw) =>
          parseJson(raw, (value) =>
            performanceOperationRequestSchema.parse(value),
          ),
        ),
        Effect.map((parsed): MemexPerformancePendingRequest => ({
          requestId: parsed.requestId,
          requestedAt: parsed.requestedAt,
          changedSettingIds: parsed.changedSettingIds,
          restartServices: parsed.restartServices,
        })),
        Effect.catch((error) =>
          isEnoent(error)
            ? Effect.succeed(null)
            : Effect.map(readStat(filePath), (fileStat) => ({
                requestId: extractRequestIdFromFilename(filename),
                requestedAt: (fileStat?.mtime ?? new Date()).toISOString(),
                changedSettingIds: [],
                restartServices: [],
              })),
        ),
      );
    });
  }

  readLastResult(): Effect.Effect<
    MemexPerformanceOperationResult | null,
    unknown
  > {
    return Effect.gen({ self: this }, function* () {
      const entries = yield* this.listOperationEntries();
      const candidates = yield* Effect.all(
        entries
          .filter(
            (entry) =>
              entry.startsWith(PERFORMANCE_REQUEST_PREFIX) &&
              (entry.endsWith(".complete") || entry.endsWith(".failed")),
          )
          .map((filename) => this.readFinishedOperation(filename)),
        { concurrency: "unbounded" },
      );
      const [latest] = candidates
        .filter((candidate) => candidate !== null)
        .sort((left, right) =>
          right.sortMs !== left.sortMs
            ? right.sortMs - left.sortMs
            : right.filename.localeCompare(left.filename),
        );
      return latest?.result ?? null;
    });
  }

  private readFinishedOperation(filename: string): Effect.Effect<{
    sortMs: number;
    filename: string;
    result: MemexPerformanceOperationResult;
  } | null> {
    return Effect.gen({ self: this }, function* () {
      const filePath = path.join(this.deps.operationsDirectory, filename);
      const fileStat = yield* readStat(filePath);
      if (!fileStat) return null;

      const status: "complete" | "failed" = filename.endsWith(".complete")
        ? "complete"
        : "failed";
      // An unreadable request still has its ID in the filename.
      const request = yield* this.readOptionalJson(
        filePath,
        performanceOperationRequestSchema,
      );
      const requestId =
        request?.requestId ?? extractRequestIdFromFilename(filename);
      // Companion .error file is optional if the runner failed before writing it.
      const failure =
        status === "failed"
          ? yield* this.readOptionalJson(
              path.join(
                this.deps.operationsDirectory,
                `${filename.slice(0, -".failed".length)}.error`,
              ),
              operationErrorSchema,
            )
          : null;
      const finishedAt = failure?.failedAt ?? fileStat.mtime.toISOString();
      const parsedFinishedMs = Date.parse(finishedAt);
      return {
        sortMs: Number.isFinite(parsedFinishedMs)
          ? parsedFinishedMs
          : fileStat.mtimeMs,
        filename,
        result: {
          requestId,
          status,
          finishedAt,
          ...(failure?.error ? { error: failure.error } : {}),
        },
      };
    });
  }

  private readOptionalJson<T>(
    filePath: string,
    schema: z.ZodType<T>,
  ): Effect.Effect<T | null> {
    return readText(filePath).pipe(
      Effect.flatMap((raw) => parseJson(raw, (value) => schema.parse(value))),
      Effect.catch(() => Effect.succeed(null)),
    );
  }

  /** Runs one settings change at a time. */
  enqueueWrite<A, E>(work: Effect.Effect<A, E>): Effect.Effect<A, E> {
    return this.writes.withPermit(work);
  }

  writeSettingsAndOperation(params: {
    settings: MemexPerformanceSettingsDocument;
    operation: {
      requestId: string;
      instanceId: string;
      requestedAt: string;
      values: Record<string, MemexPerformanceSettingValue>;
      changedSettingIds: string[];
      restartServices: string[];
    };
  }): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      yield* writeJsonAtomically(this.deps.settingsFilePath, params.settings);

      const operationPayload: PerformanceOperationRequestDocument = {
        requestId: params.operation.requestId,
        operation: "performance",
        instanceId: params.operation.instanceId,
        requestedAt: params.operation.requestedAt,
        values: params.operation.values,
        changedSettingIds: params.operation.changedSettingIds,
        restartServices: params.operation.restartServices,
      };
      const operationPath = path.join(
        this.deps.operationsDirectory,
        `${PERFORMANCE_REQUEST_PREFIX}${params.operation.requestId}.json`,
      );
      yield* writeJsonAtomically(operationPath, operationPayload);
    });
  }
}
