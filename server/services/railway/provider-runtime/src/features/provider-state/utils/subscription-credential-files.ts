import { Effect } from "effect";
import {
  chmod,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
} from "node:fs/promises";
import { join, isAbsolute, dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";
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

  async prepare(path: string): Promise<void> {
    await mkdir(path, { recursive: true, mode: 0o700 });
    await chmod(path, 0o700);
    for (let directory = path; ; directory = dirname(directory)) {
      await this.syncDirectory(directory);
      if (directory === this.root || directory === dirname(directory)) break;
    }
  }

  async persist(path: string, credential: string): Promise<void> {
    const recoveryDirectory = dirname(path);
    const temporary = join(recoveryDirectory, `.credential-${randomUUID()}`);
    const file = await open(temporary, "wx", 0o600);
    try {
      await file.writeFile(
        JSON.stringify(this.encryption.encryptText(credential)),
      );
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(
      temporary,
      join(recoveryDirectory, "credential-recovery.json"),
    );
    await this.syncDirectory(recoveryDirectory);
  }

  async read(path: string): Promise<string> {
    return this.encryption.decryptText(
      JSON.parse(
        await readFile(join(dirname(path), "credential-recovery.json"), "utf8"),
      ),
    );
  }

  async syncNativeCredential(path: string, fileName: string): Promise<void> {
    const file = await open(join(path, fileName), "r");
    try {
      await file.sync();
    } finally {
      await file.close();
    }
    await this.syncDirectory(dirname(join(path, fileName)));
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

  private async syncDirectory(path: string): Promise<void> {
    const directory = await open(path, "r");
    try {
      await directory.sync();
    } finally {
      await directory.close();
    }
  }
}
