import { cp, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Effect } from "effect";
import { attempt, cleanUp, untilAborted } from "../../core/utils/attempt";
import type {
  NativeStateCheckpoint,
  NativeStateHomeLease,
  NativeStateHomeManagerInterface,
} from "../types";

const WORKSPACE_CHECKPOINT_DIRECTORY = ".memex-workspace";

export interface NativeStateCheckpointStore {
  restore(
    checkpoint: NativeStateCheckpoint,
    destination: string,
  ): Effect.Effect<void, unknown>;
  capture(params: {
    sessionId: string;
    source: string;
    nextGeneration: number;
    excludeRootFiles?: readonly string[];
  }): Effect.Effect<NativeStateCheckpoint, unknown>;
}

export class NativeStateHomeManager implements NativeStateHomeManagerInterface {
  constructor(private readonly checkpoints: NativeStateCheckpointStore) {}

  /** A failure or an abort of the signal leaves no own directory behind. */
  acquire(params: {
    sessionId: string;
    checkpoint?: NativeStateCheckpoint;
    directory?: string;
    signal?: AbortSignal;
  }): Effect.Effect<NativeStateHomeLease, unknown> {
    const removeDirectory = (path: string) =>
      attempt(() => rm(path, { recursive: true, force: true }));
    return Effect.gen({ self: this }, function* () {
      const { checkpoint, directory, signal } = params;
      const path =
        directory ??
        (yield* attempt(() => mkdtemp(join(tmpdir(), "memex-provider-home-"))));
      // The owner of a given directory removes it.
      const dispose = directory ? Effect.void : removeDirectory(path);
      if (checkpoint) {
        const restore = this.checkpoints.restore(checkpoint, path);
        yield* (signal ? untilAborted(signal, restore) : restore).pipe(
          Effect.onError(() => cleanUp(dispose, { resource: "native home" })),
        );
      }
      return {
        path,
        checkpoint,
        capture: (nextGeneration, excludeRootFiles, workspacePath) =>
          Effect.gen({ self: this }, function* () {
            if (workspacePath) {
              const target = join(path, WORKSPACE_CHECKPOINT_DIRECTORY);
              yield* removeDirectory(target);
              yield* attempt(() =>
                cp(workspacePath, target, { recursive: true, force: true }),
              );
            }
            return yield* this.checkpoints.capture({
              sessionId: params.sessionId,
              source: path,
              nextGeneration,
              excludeRootFiles,
            });
          }),
        dispose,
      } satisfies NativeStateHomeLease;
    });
  }
}
