import { cp, lstat, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

const WORKSPACE_CHECKPOINT_DIRECTORY = ".memex-workspace";

export interface NativeStateCheckpoint {
  objectPath: string;
  generation: number;
  checksum?: string;
}

export interface NativeStateCheckpointStore {
  restore(
    checkpoint: NativeStateCheckpoint,
    destination: string,
  ): Promise<void>;
  capture(params: {
    sessionId: string;
    source: string;
    nextGeneration: number;
    excludeRootFiles?: readonly string[];
  }): Promise<NativeStateCheckpoint>;
}

export interface NativeStateHomeLease {
  path: string;
  checkpoint?: NativeStateCheckpoint;
  restoreWorkspace(destination: string): Promise<void>;
  capture(
    nextGeneration: number,
    excludeRootFiles?: readonly string[],
    workspacePath?: string,
  ): Promise<NativeStateCheckpoint>;
  dispose(): Promise<void>;
}

export class NativeStateHomeManager {
  constructor(private readonly checkpoints: NativeStateCheckpointStore) {}

  async acquire(params: {
    sessionId: string;
    checkpoint?: NativeStateCheckpoint;
    directory?: string;
  }): Promise<NativeStateHomeLease> {
    const path =
      params.directory ??
      (await mkdtemp(join(tmpdir(), "memex-provider-home-")));
    if (params.checkpoint) {
      try {
        await this.checkpoints.restore(params.checkpoint, path);
      } catch (error) {
        if (!params.directory) {
          await rm(path, { recursive: true, force: true });
        }
        throw error;
      }
    }
    return {
      path,
      checkpoint: params.checkpoint,
      restoreWorkspace: async (destination) => {
        const source = join(path, WORKSPACE_CHECKPOINT_DIRECTORY);
        try {
          if (!(await lstat(source)).isDirectory()) {
            throw new Error("Workspace checkpoint is not a directory");
          }
        } catch (error) {
          // Older checkpoints contain native state without workspace files.
          if (
            error instanceof Error &&
            "code" in error &&
            error.code === "ENOENT"
          ) {
            return;
          }
          throw error;
        }
        await cp(source, destination, {
          recursive: true,
          force: true,
        });
      },
      capture: async (nextGeneration, excludeRootFiles, workspacePath) => {
        if (workspacePath) {
          const workspaceCheckpoint = join(
            path,
            WORKSPACE_CHECKPOINT_DIRECTORY,
          );
          await rm(workspaceCheckpoint, {
            recursive: true,
            force: true,
          });
          await cp(workspacePath, workspaceCheckpoint, {
            recursive: true,
            force: true,
          });
        }
        return this.checkpoints.capture({
          sessionId: params.sessionId,
          source: path,
          nextGeneration,
          excludeRootFiles,
        });
      },
      dispose: async () => {
        if (!params.directory) await rm(path, { recursive: true, force: true });
      },
    };
  }
}
