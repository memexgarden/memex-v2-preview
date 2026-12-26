import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { Effect } from "effect";
import { attempt } from "../../core/utils/attempt";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import type {
  ProcessLaunchSpec,
  RuntimeOutputLine,
  RuntimeProcessExit,
  RuntimeProcessHandle,
  ProcessExecutor,
} from "../types";

class AsyncLineQueue implements AsyncIterable<RuntimeOutputLine> {
  private readonly values: RuntimeOutputLine[] = [];
  private readonly waiters: Array<
    (value: IteratorResult<RuntimeOutputLine>) => void
  > = [];
  private closed = false;

  push(value: RuntimeOutputLine): void {
    const waiter = this.waiters.shift();
    if (waiter) waiter({ value, done: false });
    else this.values.push(value);
  }

  close(): void {
    this.closed = true;
    for (const waiter of this.waiters.splice(0)) {
      waiter({ value: undefined, done: true });
    }
  }

  [Symbol.asyncIterator](): AsyncIterator<RuntimeOutputLine> {
    return {
      next: () => {
        const value = this.values.shift();
        if (value) return Promise.resolve({ value, done: false });
        if (this.closed) {
          return Promise.resolve({ value: undefined, done: true });
        }
        return new Promise((resolve) => this.waiters.push(resolve));
      },
    };
  }
}

class NodeRuntimeProcessHandle implements RuntimeProcessHandle {
  readonly output: AsyncIterable<RuntimeOutputLine>;
  private readonly queue: AsyncLineQueue;
  private readonly exit: Promise<{
    code: number | null;
    signal: NodeJS.Signals | null;
  }>;
  private forceKillTimer?: NodeJS.Timeout;
  private hasExited = false;

  constructor(private readonly child: ChildProcessWithoutNullStreams) {
    this.queue = new AsyncLineQueue();
    this.output = this.queue;
    this.exit = new Promise((resolve, reject) => {
      let stdinError: Error | undefined;
      child.stdin.on("error", (error: Error) => {
        stdinError ??= error;
      });
      child.once("error", reject);
      child.once("exit", () => {
        // The wrapper may exit before native descendants close their
        // pipes. Reap the remaining group even on a successful exit.
        try {
          this.signalProcessTree("SIGKILL");
        } catch (error) {
          reject(error);
        }
        this.hasExited = true;
      });
      child.once("close", (code, signal) => {
        if (stdinError) reject(stdinError);
        else resolve({ code, signal });
      });
    });
    void this.exit.catch(() => undefined);
    for (const [channel, stream] of [
      ["stdout", child.stdout],
      ["stderr", child.stderr],
    ] as const) {
      const reader = createInterface({ input: stream });
      reader.on("line", (line) => this.queue.push({ channel, line }));
    }
    const closeOutput = () => {
      if (this.forceKillTimer) clearTimeout(this.forceKillTimer);
      this.queue.close();
    };
    child.once("error", closeOutput);
    child.once("close", closeOutput);
  }

  get pid(): number | undefined {
    return this.child.pid;
  }

  write(message: unknown): void {
    if (!this.child.stdin.writable) throw new Error("Runtime stdin is closed");
    this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  writeInput(value: string): void {
    if (!this.child.stdin.writable) throw new Error("Runtime stdin is closed");
    this.child.stdin.write(`${value}\n`);
  }

  cancel(): void {
    // The system can give the ID of an ended process group to another one.
    if (this.hasExited || this.forceKillTimer) return;
    if (!this.signalProcessTree("SIGTERM")) return;
    this.forceKillTimer = setTimeout(() => {
      try {
        this.signalProcessTree("SIGKILL");
      } catch (error) {
        console.error("Provider process-tree cleanup failed", {
          pid: this.child.pid,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }, 5_000);
    this.forceKillTimer.unref();
  }

  private signalProcessTree(signal: NodeJS.Signals): boolean {
    const pid = this.child.pid;
    if (!pid) return false;
    if (process.platform === "win32") {
      // Production runs on Linux; Windows does not support POSIX groups.
      return this.child.kill(signal);
    }
    try {
      process.kill(-pid, signal);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ESRCH") return false;
      throw error;
    }
  }

  wait(): Promise<RuntimeProcessExit> {
    return this.exit;
  }
}

export class NodeProcessExecutor implements ProcessExecutor {
  private readonly active = new Map<RuntimeProcessHandle, ProcessLaunchSpec>();
  private stopping = false;

  constructor(private readonly inheritedEnvironment: NodeJS.ProcessEnv) {}

  hasActiveProcesses(): boolean {
    return this.active.size > 0;
  }

  shutdown(): Effect.Effect<void> {
    return Effect.suspend(() => {
      this.stopping = true;
      for (const [handle, spec] of this.active)
        if (!spec.finishesAtShutdown) handle.cancel();
      return Effect.forEach(
        Array.from(this.active.keys()),
        (handle) => Effect.ignore(attempt(() => handle.wait())),
        { concurrency: "unbounded", discard: true },
      );
    });
  }

  start(spec: ProcessLaunchSpec): Promise<RuntimeProcessHandle> {
    return runRuntimeEffect(this.launch(spec));
  }

  private launch(
    spec: ProcessLaunchSpec,
  ): Effect.Effect<RuntimeProcessHandle, unknown> {
    return Effect.gen({ self: this }, function* () {
      if (this.stopping) {
        return yield* Effect.fail(
          new Error("Provider runtime is shutting down"),
        );
      }
      if (spec.signal?.aborted) return yield* Effect.fail(spec.signal.reason);
      const { child, handle } = yield* Effect.try({
        try: () => this.spawn(spec),
        catch: (error) => error,
      });
      yield* attempt(() => once(child, "spawn")).pipe(
        Effect.andThen(
          attempt(() => {
            spec.signal?.throwIfAborted();
            for (const message of spec.initialMessages ?? [])
              handle.write(message);
          }),
        ),
        Effect.onError(() => {
          handle.cancel();
          return Effect.ignore(attempt(() => handle.wait()));
        }),
      );
      return handle;
    });
  }

  private spawn(spec: ProcessLaunchSpec): {
    child: ChildProcessWithoutNullStreams;
    handle: RuntimeProcessHandle;
  } {
    const child = spawn(spec.command, spec.args, {
      cwd: spec.cwd,
      env: {
        ...this.inheritedEnvironment,
        ...spec.env,
        ...spec.secretEnv,
      },
      stdio: ["pipe", "pipe", "pipe"],
      // Keep the group attached to this handle, not our server's group.
      detached: process.platform !== "win32",
    });
    const handle = new NodeRuntimeProcessHandle(child);
    this.active.set(handle, spec);
    const abort = () => handle.cancel();
    spec.signal?.addEventListener("abort", abort, { once: true });
    void handle
      .wait()
      .catch(() => undefined)
      .finally(() => {
        this.active.delete(handle);
        spec.signal?.removeEventListener("abort", abort);
      });
    return { child, handle };
  }
}
