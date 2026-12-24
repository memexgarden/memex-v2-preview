import { Effect, Semaphore } from "effect";
import { z } from "zod";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  MemexUpdateChoice,
  MemexUpdatePreferences,
} from "@app/common/features/self-hosting/utils/releases";

const updatePreferencesDocumentSchema = z.object({
  schemaVersion: z.literal(1),
  autoUpdates: z.boolean(),
  dismissedVersionsByAdmin: z.record(z.string(), z.string()),
});

type UpdatePreferencesDocument = z.infer<
  typeof updatePreferencesDocumentSchema
>;

function isMissingFile(error: unknown): boolean {
  return (
    !!error &&
    typeof error === "object" &&
    "code" in error &&
    error.code === "ENOENT"
  );
}

export class UpdatePreferencesStorage {
  private readonly writes = Semaphore.makeUnsafe(1);

  constructor(private readonly deps: { filePath: string }) {}

  private readDocument(): Effect.Effect<
    UpdatePreferencesDocument | null,
    unknown
  > {
    return Effect.gen({ self: this }, function* () {
      const raw = yield* Effect.tryPromise({
        try: (signal) =>
          readFile(this.deps.filePath, { encoding: "utf8", signal }),
        catch: (error) => error,
      }).pipe(
        Effect.catch((error) =>
          isMissingFile(error) ? Effect.succeed(null) : Effect.fail(error),
        ),
      );
      if (raw === null) return null;
      return yield* Effect.try({
        try: () => updatePreferencesDocumentSchema.parse(JSON.parse(raw)),
        catch: (error) => error,
      });
    });
  }

  getPreferences(): Effect.Effect<MemexUpdatePreferences | null, unknown> {
    return Effect.map(this.readDocument(), (document) =>
      document ? { autoUpdates: document.autoUpdates } : null,
    );
  }

  getDismissedVersion(adminId: string): Effect.Effect<string | null, unknown> {
    return Effect.map(
      this.readDocument(),
      (document) => document?.dismissedVersionsByAdmin[adminId] ?? null,
    );
  }

  saveAdminChoice(params: {
    adminId: string;
    choice: MemexUpdateChoice;
  }): Effect.Effect<MemexUpdatePreferences, unknown> {
    return this.writes.withPermit(
      Effect.gen({ self: this }, function* () {
        const document: UpdatePreferencesDocument =
          (yield* this.readDocument()) ?? {
            schemaVersion: 1,
            autoUpdates: params.choice.autoUpdates,
            dismissedVersionsByAdmin: {},
          };
        document.autoUpdates = params.choice.autoUpdates;
        if (params.choice.dismissedVersion !== undefined) {
          if (params.choice.dismissedVersion === null) {
            delete document.dismissedVersionsByAdmin[params.adminId];
          } else {
            document.dismissedVersionsByAdmin[params.adminId] =
              params.choice.dismissedVersion;
          }
        }
        yield* Effect.tryPromise({
          try: () =>
            mkdir(path.dirname(this.deps.filePath), { recursive: true }),
          catch: (error) => error,
        });
        const temporaryPath = `${this.deps.filePath}.tmp`;
        yield* Effect.tryPromise({
          try: () =>
            writeFile(temporaryPath, `${JSON.stringify(document, null, 2)}\n`, {
              mode: 0o600,
            }),
          catch: (error) => error,
        });
        yield* Effect.tryPromise({
          try: () => rename(temporaryPath, this.deps.filePath),
          catch: (error) => error,
        });
        return { autoUpdates: document.autoUpdates };
      }),
    );
  }
}
