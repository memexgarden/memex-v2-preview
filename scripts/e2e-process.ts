import { spawn } from "node:child_process";

export function execute({
  executable = "pnpm",
  args,
  cwd,
  env = process.env,
  signal,
}: {
  executable?: string;
  args: string[];
  cwd: string;
  env?: NodeJS.ProcessEnv;
  signal: AbortSignal;
}): Promise<number> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const grouped = process.platform !== "win32";
    const child = spawn(executable, args, {
      cwd,
      env,
      stdio: "inherit",
      detached: grouped,
    });
    let failure: Error | undefined;
    let timer: NodeJS.Timeout | undefined;
    function kill(signalName: NodeJS.Signals) {
      if (!child.pid) {
        return;
      }
      try {
        if (grouped) {
          process.kill(-child.pid, signalName);
        } else {
          child.kill(signalName);
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ESRCH") {
          failure = error as Error;
        }
      }
    }
    function abort() {
      kill("SIGTERM");
      timer = setTimeout(() => kill("SIGKILL"), 10_000);
      timer.unref();
    }
    signal.addEventListener("abort", abort, { once: true });
    child.once("error", (error) => {
      failure = error;
    });
    child.once("close", (code) => {
      signal.removeEventListener("abort", abort);
      clearTimeout(timer);
      if (failure) {
        reject(failure);
      } else if (signal.aborted) {
        reject(signal.reason);
      } else {
        resolve(code ?? 1);
      }
    });
    if (signal.aborted) {
      abort();
    }
  });
}
