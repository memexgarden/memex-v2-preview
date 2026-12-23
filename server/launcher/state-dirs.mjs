import { Effect } from "effect";
import { io } from "./io.mjs";
import { createHash } from "node:crypto";
import { lstat, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export function stateDirs(stateDir) {
  const key = createHash("sha256").update(stateDir).digest("hex").slice(0, 12);
  return {
    logsDir: path.join(stateDir, "logs"),
    pidsDir: path.join(stateDir, "pids"),
    // macOS allows 103 bytes for a socket path, which a state directory in
    // a deep checkout exceeds, so the length must not depend on it.
    pgSocketDir: path.join(os.tmpdir(), `memex-pg-${key}`),
  };
}

// The socket directory sits under the system temp folder, which other users can
// write to on Linux. Postgres trusts local connections through the socket, so
// a directory that another user made first would give them the database.
export const makeSocketDirEffect = Effect.fnUntraced(function* (dir) {
  yield* io(() => mkdir(dir, { recursive: true, mode: 0o700 }));
  const info = yield* io(() => lstat(dir));
  const owner = process.getuid?.() ?? info.uid;
  if (!info.isDirectory() || info.uid !== owner || info.mode & 0o077) {
    return yield* Effect.fail(
      new Error(
        `${dir} must be a directory that only this user owns and can open. Remove it and start again.`,
      ),
    );
  }
});

export function makeSocketDir(dir) {
  return Effect.runPromise(makeSocketDirEffect(dir));
}
