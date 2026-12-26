import { Cause, Effect, Exit } from "effect";
import { randomUUID } from "node:crypto";
import { access, mkdir, open, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

// Keep Node errors intact. Callers use codes such as ENOENT and EADDRINUSE.
export function io(operation) {
  return Effect.tryPromise({
    try: (signal) => Promise.resolve(operation(signal)),
    catch: (error) => error,
  });
}

// A failed yield exits a generator without entering JavaScript catch or finally.
// Restore the original exception for steps inside those blocks.
export function* guarded(work) {
  const exit = yield* Effect.exit(work);
  if (Exit.isFailure(exit)) {
    if (Cause.hasInterrupts(exit.cause))
      return yield* Effect.failCause(exit.cause);
    throw Cause.squash(exit.cause);
  }
  return exit.value;
}

export function pathExists(filePath) {
  return Effect.isSuccess(io(() => access(filePath)));
}

/**
 * Writes a file that another process can read at any time. The content gets
 * its name when it is complete, so a reader finds the old or the new file.
 */
export function writeSharedFile(
  filePath,
  content,
  { mode, directoryMode = 0o777 },
) {
  // The name must not end in .json: the stop command reads each such file.
  const temporary = `${filePath}.${randomUUID()}.tmp`;
  return Effect.gen(function* () {
    yield* io(() =>
      mkdir(path.dirname(filePath), { recursive: true, mode: directoryMode }),
    );
    yield* Effect.acquireUseRelease(
      io(() => open(temporary, "wx", mode)),
      (file) =>
        Effect.gen(function* () {
          yield* io(() => file.writeFile(content));
          const previous = yield* io(() =>
            stat(filePath).catch((error) => {
              if (error.code === "ENOENT") return null;
              throw error;
            }),
          );
          // Root can replace a file that the user of a service must still read.
          // That user can change what a name in this folder leads to.
          if (previous && process.getuid?.() === 0) {
            yield* io(() => file.chown(previous.uid, previous.gid));
          }
        }),
      (file) => io(() => file.close()),
    );
    yield* io(() => rename(temporary, filePath));
  }).pipe(
    Effect.onError(() =>
      Effect.ignore(io(() => rm(temporary, { force: true }))),
    ),
    Effect.uninterruptible,
  );
}
