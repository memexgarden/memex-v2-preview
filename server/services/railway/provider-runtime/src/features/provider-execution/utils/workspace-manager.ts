import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Effect } from "effect";
import type { AiExecutionRequest } from "../../core/types";
import { attempt, cleanUp } from "../../core/utils/attempt";

export interface ExecutionWorkspaceLease {
  path: string;
  dispose: Effect.Effect<void, unknown>;
}

export class ExecutionWorkspaceManager {
  constructor(private readonly root: string) {}

  /** A failure or an interruption leaves no directory behind. */
  acquire(
    request: AiExecutionRequest,
    options: { workspaceId?: string } = {},
  ): Effect.Effect<ExecutionWorkspaceLease, unknown> {
    const workspaceId = options.workspaceId ?? request.executionId;
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(workspaceId)) {
      return Effect.fail(
        new Error(`Unsafe workspace identity: ${workspaceId}`),
      );
    }
    const path = join(this.root, workspaceId);
    const dispose = attempt(() => rm(path, { recursive: true, force: true }));
    return Effect.gen(function* () {
      yield* dispose;
      yield* attempt(() => mkdir(path, { recursive: true, mode: 0o700 }));
      for (const file of request.workspace.files) {
        if (
          !file.path ||
          file.path.startsWith("/") ||
          file.path.split(/[\\/]/).includes("..")
        ) {
          return yield* Effect.fail(
            new Error(`Unsafe workspace path: ${file.path}`),
          );
        }
        const { content } = file;
        if (content === undefined) continue;
        const target = join(path, file.path);
        yield* attempt(() => mkdir(dirname(target), { recursive: true }));
        yield* attempt(() => writeFile(target, content));
      }
      return { path, dispose };
    }).pipe(Effect.onError(() => cleanUp(dispose, { resource: "workspace" })));
  }
}
