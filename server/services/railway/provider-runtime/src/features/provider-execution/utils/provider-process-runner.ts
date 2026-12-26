import { Effect } from "effect";
import { attempt } from "../../core/utils/attempt";
import type {
  ProcessExecutor,
  ProcessLaunchSpec,
  RuntimeProcessHandle,
} from "../types";

export interface ProviderProcessRunSpec {
  executionId: string;
  userId: string;
  provider: string;
  nativeHome: string;
  process: ProcessLaunchSpec;
  timeoutMs?: number;
}

export interface ProviderProcessRunner {
  start(
    spec: ProviderProcessRunSpec,
  ): Effect.Effect<RuntimeProcessHandle, unknown>;
}

/**
 * Runs provider app servers and CLIs directly in the Railway service. The
 * coordinator supplies a per-run home and workspace and disposes both after
 * the process exits.
 */
export class RailwayProviderProcessRunner implements ProviderProcessRunner {
  constructor(private readonly processes: ProcessExecutor) {}

  start(
    spec: ProviderProcessRunSpec,
  ): Effect.Effect<RuntimeProcessHandle, unknown> {
    return attempt(() =>
      this.processes.start({
        ...spec.process,
        env: {
          ...spec.process.env,
          HOME: spec.nativeHome,
          XDG_CONFIG_HOME: `${spec.nativeHome}/.config`,
          XDG_CACHE_HOME: `${spec.nativeHome}/.cache`,
          XDG_DATA_HOME: `${spec.nativeHome}/.local/share`,
        },
      }),
    ).pipe(Effect.map((handle) => this.withTimeout(handle, spec.timeoutMs)));
  }

  private withTimeout(
    handle: RuntimeProcessHandle,
    timeoutMs: number | undefined,
  ): RuntimeProcessHandle {
    let timedOut = false;
    const timeout = timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          handle.cancel();
        }, timeoutMs)
      : undefined;
    timeout?.unref();

    return {
      pid: handle.pid,
      output: handle.output,
      write: (message) => handle.write(message),
      writeInput: (value) => handle.writeInput(value),
      cancel: () => handle.cancel(),
      wait: async () => {
        try {
          return { ...(await handle.wait()), timedOut };
        } finally {
          if (timeout) clearTimeout(timeout);
        }
      },
    };
  }
}
