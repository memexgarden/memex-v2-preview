import { Effect } from "effect";
import {
  chmod,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  type FileHandle,
} from "node:fs/promises";
import { join, isAbsolute, dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { attempt } from "../../core/utils/attempt";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import { RuntimeEncryption } from "../../core/utils/encryption";
import type {
  SubscriptionCredentialFilesInterface,
  SubscriptionCredentialWork,
} from "../types";

const OWNER_ID = /^[a-f0-9-]{36}$/i;

/** Recovery files must live on the service's persistent, encrypted volume. */
export class SubscriptionCredentialFiles implements SubscriptionCredentialFilesInterface {
  constructor(
    private readonly root: string,
    private readonly encryption: RuntimeEncryption,
  ) {
    if (!isAbsolute(root))
      throw new Error("Subscription auth root must be absolute");
    this.root = resolve(root);
  }

  directory(userId: string, connectionId: string, workId: string): string {
    for (const id of [userId, connectionId, workId]) {
      if (!OWNER_ID.test(id)) throw new Error("Invalid credential owner id");
    }
    return join(this.root, userId, connectionId, workId, "home");
  }

  prepare(path: string): Promise<void> {
    return runRuntimeEffect(
      Effect.gen({ self: this }, function* () {
        yield* attempt(() => mkdir(path, { recursive: true, mode: 0o700 }));
        yield* attempt(() => chmod(path, 0o700));
        for (let directory = path; ; directory = dirname(directory)) {
          yield* this.sync(directory);
          if (directory === this.root || directory === dirname(directory))
            break;
        }
      }),
    );
  }

  persist(path: string, credential: string): Promise<void> {
    const recoveryDirectory = dirname(path);
    const temporary = join(recoveryDirectory, `.credential-${randomUUID()}`);
    return runRuntimeEffect(
      Effect.gen({ self: this }, function* () {
        yield* useFile(
          attempt(() => open(temporary, "wx", 0o600)),
          (file) =>
            attempt(() =>
              file.writeFile(
                JSON.stringify(this.encryption.encryptText(credential)),
              ),
            ).pipe(Effect.andThen(attempt(() => file.sync()))),
        );
        yield* attempt(() =>
          rename(
            temporary,
            join(recoveryDirectory, "credential-recovery.json"),
          ),
        );
        yield* this.sync(recoveryDirectory);
      }).pipe(
        // Each repeated save would leave one more file on the volume.
        Effect.onError(() =>
          Effect.ignore(attempt(() => rm(temporary, { force: true }))),
        ),
      ),
    );
  }

  async read(path: string): Promise<string> {
    return this.encryption.decryptText(
      JSON.parse(
        await readFile(join(dirname(path), "credential-recovery.json"), "utf8"),
      ),
    );
  }

  syncNativeCredential(path: string, fileName: string): Promise<void> {
    const file = join(path, fileName);
    return runRuntimeEffect(
      this.sync(file).pipe(Effect.andThen(this.sync(dirname(file)))),
    );
  }

  list(): Effect.Effect<SubscriptionCredentialWork[], unknown> {
    return Effect.gen({ self: this }, function* () {
      const work: SubscriptionCredentialWork[] = [];
      for (const userId of yield* this.readIds(this.root)) {
        const userDirectory = join(this.root, userId);
        for (const connectionId of yield* this.readIds(userDirectory)) {
          const directory = join(userDirectory, connectionId);
          for (const workId of yield* this.readIds(directory))
            work.push({ userId, connectionId, workId });
        }
      }
      return work;
    });
  }

  async remove(path: string): Promise<void> {
    await rm(dirname(path), { recursive: true, force: true });
  }

  private readIds(directory: string): Effect.Effect<string[], unknown> {
    return Effect.tryPromise({
      try: () => readdir(directory),
      catch: (error) => error,
    }).pipe(
      Effect.map((names) => names.filter((name) => OWNER_ID.test(name))),
      // Nothing was written yet, or a session removed its home just now.
      Effect.catchIf(
        (error) =>
          error instanceof Error && "code" in error && error.code === "ENOENT",
        () => Effect.succeed([]),
      ),
    );
  }

  /** A new file survives a crash only when its directory is saved too. */
  private sync(path: string): Effect.Effect<void, unknown> {
    return useFile(
      attempt(() => open(path, "r")),
      (file) => attempt(() => file.sync()),
    );
  }
}

function useFile(
  openFile: Effect.Effect<FileHandle, unknown>,
  use: (file: FileHandle) => Effect.Effect<void, unknown>,
): Effect.Effect<void, unknown> {
  return Effect.acquireUseRelease(openFile, use, (file) =>
    attempt(() => file.close()),
  );
}
