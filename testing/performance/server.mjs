import { fork } from "node:child_process";
import { once } from "node:events";

// Forks a Node server that sends "listening" over IPC once it accepts
// requests, as testing/e2e/start-app.ts does. A timeout or an early exit
// both mean that the server did not start, and the child does not outlive
// the error.
export async function startServer({ script, args, env, timeout = 60000 }) {
  const app = fork(script, args, { env });
  const exit = once(app, "exit");
  const ready = await Promise.race([
    once(app, "message", { signal: AbortSignal.timeout(timeout) }),
    exit.then(() => null),
  ]).catch(() => null);
  if (ready?.[0] !== "listening") {
    app.kill("SIGKILL");
    await exit;
    throw new Error("Local benchmark server failed to start");
  }
  return {
    async stop() {
      if (app.connected) {
        app.disconnect();
      }
      const kill = setTimeout(() => app.kill("SIGKILL"), 10000);
      try {
        await exit;
      } finally {
        clearTimeout(kill);
      }
      const [code, signal] = await exit;
      if (signal || code !== 0) {
        throw new Error(`Benchmark server shutdown failed: ${signal ?? code}`);
      }
    },
  };
}
