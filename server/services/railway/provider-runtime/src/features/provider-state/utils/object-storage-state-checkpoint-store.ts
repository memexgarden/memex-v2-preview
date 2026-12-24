import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { promisify } from "node:util";
import { gunzip, gzip } from "node:zlib";
import { Effect } from "effect";
import type { ObjectStorageServiceInterface } from "@app/common/features/object-storage/types";
import { attempt } from "../../core/utils/attempt";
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

const withDeadline = <Result>(transfer: Effect.Effect<Result, unknown>) =>
  transfer.pipe(
    Effect.timeoutOrElse({
      duration: TRANSFER_TIMEOUT,
      orElse: () =>
        Effect.fail(new Error("The transfer of the saved state took too long")),
    }),
  );

export class ObjectStorageNativeStateCheckpointStore implements NativeStateCheckpointStore {
  constructor(
    private readonly objectStorage: ObjectStorageServiceInterface,
    private readonly encryption: RuntimeEncryption,
    private readonly bucket = "ai-runtime-state",
  ) {}

  /** An interruption ends the download. */
  restore(
    checkpoint: NativeStateCheckpoint,
    destination: string,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const body = yield* withDeadline(
        attempt(async (signal) => {
          const { data, error } = await this.objectStorage.download({
            bucket: this.bucket,
            path: checkpoint.objectPath,
            signal,
          });
          if (error || !data) {
            throw new Error(
              error?.message ?? "State bundle could not be downloaded",
            );
          }
          return data.text();
        }),
      );
      const bundle = yield* attempt(() => this.openBundle(body, checkpoint));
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

  private async openBundle(
    body: string,
    checkpoint: NativeStateCheckpoint,
  ): Promise<StateBundle> {
    const encrypted = JSON.parse(body) as EncryptedStateBundle;
    const decrypted = this.encryption.decrypt(encrypted);
    if (encrypted.compression && encrypted.compression !== "gzip") {
      throw new Error("State bundle uses unsupported compression");
    }
    const cleartext =
      encrypted.compression === "gzip"
        ? await gunzipAsync(decrypted)
        : decrypted;
    if (
      checkpoint.checksum &&
      createHash("sha256").update(cleartext).digest("hex") !==
        checkpoint.checksum
    ) {
      throw new Error("State bundle checksum mismatch");
    }
    return JSON.parse(cleartext.toString("utf8")) as StateBundle;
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
        files: yield* attempt(() =>
          this.readFiles(params.source, params.excludeRootFiles),
        ),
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
      const { error } = yield* withDeadline(
        attempt(() =>
          this.objectStorage.upload({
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

  private async readFiles(
    root: string,
    excludeRootFiles: readonly string[] = [],
  ): Promise<StateBundle["files"]> {
    const files: StateBundle["files"] = [];
    const visit = async (directory: string): Promise<void> => {
      for (const entry of await readdir(directory, {
        withFileTypes: true,
      })) {
        const path = join(directory, entry.name);
        const relativePath = relative(root, path);
        const rootEntry = relativePath.split(/[\\/]/, 1)[0];
        if (TRANSIENT_ROOT_ENTRIES.has(rootEntry)) continue;
        if (excludeRootFiles.includes(relativePath)) continue;
        if (entry.isDirectory()) await visit(path);
        else if (entry.isFile()) {
          files.push({
            path: relativePath,
            content: (await readFile(path)).toString("base64"),
          });
        }
      }
    };
    await visit(root);
    return files;
  }
}
