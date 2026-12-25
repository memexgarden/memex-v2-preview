import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { promisify } from "node:util";
import { gunzip, gzip } from "node:zlib";
import { Effect } from "effect";
import type { ObjectStorageServiceInterface } from "@app/common/features/object-storage/types";
import { attempt, untilAborted } from "../../core/utils/attempt";
import { RuntimeEncryption } from "../../core/utils/encryption";
import type { NativeStateCheckpointStore } from "./native-state-home";
import type { NativeStateCheckpoint } from "../types";

interface StateBundle {
  version: 1;
  files: Array<{ path: string; content: string }>;
}

interface EncryptedStateBundle {
  ciphertext: string;
  iv: string;
  compression?: string;
}

const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);
const TRANSIENT_ROOT_ENTRIES = new Set([".cache", ".tmp", "tmp"]);
const MAX_CHECKPOINT_UPLOAD_BYTES = 45 * 1024 * 1024;

/** Longer than any healthy transfer. Without it, a run could wait forever. */
const TRANSFER_TIMEOUT = "2 minutes";

/** The requests of the object storage end when the signal aborts. */
type OpenObjectStorage = (
  signal?: AbortSignal,
) => Pick<ObjectStorageServiceInterface, "download" | "upload">;

export class ObjectStorageNativeStateCheckpointStore implements NativeStateCheckpointStore {
  constructor(
    private readonly openObjectStorage: OpenObjectStorage,
    private readonly encryption: RuntimeEncryption,
    /** Its abort ends the running transfers. */
    private readonly stopSignal = new AbortController().signal,
    private readonly bucket = "ai-runtime-state",
  ) {}

  private withDeadline<Result>(
    transfer: Effect.Effect<Result, unknown>,
  ): Effect.Effect<Result, unknown> {
    return untilAborted(this.stopSignal, transfer).pipe(
      Effect.timeoutOrElse({
        duration: TRANSFER_TIMEOUT,
        orElse: () =>
          Effect.fail(
            new Error("The transfer of the saved state took too long"),
          ),
      }),
    );
  }

  /** An interruption ends the download. */
  restore(
    checkpoint: NativeStateCheckpoint,
    destination: string,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const body = yield* this.withDeadline(
        attempt(async (signal) => {
          const { data, error } = await this.openObjectStorage(signal).download(
            {
              bucket: this.bucket,
              path: checkpoint.objectPath,
            },
          );
          if (error || !data) {
            throw new Error(
              error?.message ?? "State bundle could not be downloaded",
            );
          }
          return data.text();
        }),
      );
      const bundle = yield* this.openBundle(body, checkpoint);
      yield* this.writeFiles(bundle, destination);
    });
  }

  /** Not interruptible: a late write could follow the removal of the home. */
  private writeFiles(
    bundle: StateBundle,
    destination: string,
  ): Effect.Effect<void, unknown> {
    return Effect.gen(function* () {
      for (const file of bundle.files) {
        if (
          !file.path ||
          file.path.startsWith("/") ||
          file.path.split(/[\\/]/).includes("..")
        ) {
          return yield* Effect.fail(
            new Error("State bundle contains an unsafe path"),
          );
        }
        const target = join(destination, file.path);
        yield* attempt(() => mkdir(dirname(target), { recursive: true }));
        yield* attempt(() =>
          writeFile(target, Buffer.from(file.content, "base64")),
        );
      }
    }).pipe(Effect.uninterruptible);
  }

  private openBundle(
    body: string,
    checkpoint: NativeStateCheckpoint,
  ): Effect.Effect<StateBundle, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { compression, decrypted } = yield* attempt(() => {
        const encrypted = JSON.parse(body) as EncryptedStateBundle;
        return {
          compression: encrypted.compression,
          decrypted: this.encryption.decrypt(encrypted),
        };
      });
      if (compression && compression !== "gzip") {
        return yield* Effect.fail(
          new Error("State bundle uses unsupported compression"),
        );
      }
      const cleartext = compression
        ? yield* attempt(() => gunzipAsync(decrypted))
        : decrypted;
      if (
        checkpoint.checksum &&
        createHash("sha256").update(cleartext).digest("hex") !==
          checkpoint.checksum
      ) {
        return yield* Effect.fail(new Error("State bundle checksum mismatch"));
      }
      return yield* attempt(
        () => JSON.parse(cleartext.toString("utf8")) as StateBundle,
      );
    });
  }

  capture(params: {
    sessionId: string;
    source: string;
    nextGeneration: number;
    excludeRootFiles?: readonly string[];
  }): Effect.Effect<NativeStateCheckpoint, unknown> {
    return Effect.gen({ self: this }, function* () {
      const bundle: StateBundle = {
        version: 1,
        files: yield* readStateFiles(params.source, params.excludeRootFiles),
      };
      const cleartext = Buffer.from(JSON.stringify(bundle));
      const encrypted: EncryptedStateBundle = {
        ...this.encryption.encrypt(yield* attempt(() => gzipAsync(cleartext))),
        compression: "gzip",
      };
      const body = JSON.stringify(encrypted);
      const size = `${Buffer.byteLength(body)} bytes across ${bundle.files.length} files`;
      if (Buffer.byteLength(body) > MAX_CHECKPOINT_UPLOAD_BYTES) {
        return yield* Effect.fail(
          new Error(
            `Provider state checkpoint is too large to upload (${size})`,
          ),
        );
      }
      const objectPath = `${params.sessionId}/${params.nextGeneration}-${randomUUID()}.json.enc`;
      // A late upload is harmless: its path is new, and no session names it.
      const { error } = yield* this.withDeadline(
        attempt(() =>
          this.openObjectStorage().upload({
            bucket: this.bucket,
            path: objectPath,
            body,
            contentType: "application/json",
            upsert: false,
          }),
        ),
      );
      if (error) {
        return yield* Effect.fail(
          new Error(
            `State checkpoint upload failed (${size}): ${error.message}`,
          ),
        );
      }
      return {
        objectPath,
        generation: params.nextGeneration,
        checksum: createHash("sha256").update(cleartext).digest("hex"),
      };
    });
  }
}

/** An interruption ends the read before the next file. */
function readStateFiles(
  root: string,
  excludeRootFiles: readonly string[] = [],
): Effect.Effect<StateBundle["files"], unknown> {
  const visit = (
    directory: string,
  ): Effect.Effect<StateBundle["files"], unknown> =>
    Effect.gen(function* () {
      const files: StateBundle["files"] = [];
      const entries = yield* attempt(() =>
        readdir(directory, { withFileTypes: true }),
      );
      for (const entry of entries) {
        const path = join(directory, entry.name);
        const relativePath = relative(root, path);
        const rootEntry = relativePath.split(/[\\/]/, 1)[0];
        if (TRANSIENT_ROOT_ENTRIES.has(rootEntry)) continue;
        if (excludeRootFiles.includes(relativePath)) continue;
        if (entry.isDirectory()) files.push(...(yield* visit(path)));
        else if (entry.isFile()) {
          const content = yield* attempt((signal) =>
            readFile(path, { signal }),
          );
          files.push({
            path: relativePath,
            content: content.toString("base64"),
          });
        }
      }
      return files;
    });
  return visit(root);
}
