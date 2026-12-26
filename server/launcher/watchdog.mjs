import { Effect } from "effect";
import { io } from "./io.mjs";
import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import process from "node:process";
import { writeJsonAtomic } from "./activator-common.mjs";
import { STOP_WINDOW_MS } from "./stop-windows.mjs";

const runWatchdog = Effect.fnUntraced(function* () {
  const specPath = process.argv[2];
  if (!specPath) {
    process.stderr.write("Usage: node watchdog.mjs <spec.json>\n");
    process.exit(1);
  }

  const spec = JSON.parse(yield* io(() => readFile(specPath, "utf8")));
  const baseRestartDelayMs = Math.max(
    250,
    Number(spec.restartDelayMs ?? 1_000),
  );
  const maxRestartDelayMs = 5_000;
  const stopSignal = spec.stopSignal ?? "SIGTERM";
  // Listening sockets the supervisor bound and handed to this watchdog as fds
  // 3.. . The watchdog never accepts on them; it keeps them open across child
  // restarts (like a systemd socket unit), so connections wait in the kernel
  // backlog while the child restarts.
  const listenFdCount = Number.isInteger(spec.listenFdCount)
    ? spec.listenFdCount
    : 0;
  const listenFds = Array.from(
    { length: listenFdCount },
    (_, index) => 3 + index,
  );

  const childEnv = {
    ...process.env,
    ...spec.env,
    MEMEX_STOP_WINDOW_MS: String(STOP_WINDOW_MS.watchdog),
  };

  let stopping = false;
  let activeChild = null;
  let restartCount = 0;

  const openLogStream = Effect.fnUntraced(function* () {
    const stream = createWriteStream(spec.logPath, { flags: "a", mode: 0o600 });
    yield* io(
      () =>
        new Promise((resolve, reject) => {
          stream.once("open", resolve);
          stream.once("error", reject);
        }),
    );
    return stream;
  });

  const appendLogLine = Effect.fnUntraced(function* (line) {
    const stream = yield* openLogStream();
    stream.write(`${line}\n`);
    stream.end();
  });

  const writePidRecord = Effect.fnUntraced(function* (childPid) {
    const record = {
      name: spec.name,
      pid: childPid,
      supervisorPid: process.pid,
      port: spec.port ?? null,
      stopSignal,
      command: spec.command,
      args: spec.args,
      logPath: spec.logPath,
      startedAt: new Date().toISOString(),
      restartCount,
    };
    yield* writeJsonAtomic(spec.pidFile, record);
  });

  const stopActiveChild = Effect.fnUntraced(function* () {
    const child = activeChild;
    if (!child || child.exitCode !== null) return;
    try {
      child.kill(stopSignal);
    } catch {
      return;
    }
    const deadline = Date.now() + STOP_WINDOW_MS.watchdog;
    while (Date.now() < deadline && child.exitCode === null) {
      yield* Effect.sleep(100);
    }
    if (child.exitCode === null) {
      try {
        child.kill("SIGKILL");
      } catch {
        // Child already exited.
      }
    }
  });

  function shutdown() {
    return Effect.runPromise(
      Effect.gen(function* () {
        if (stopping) return;
        stopping = true;
        yield* stopActiveChild();
        yield* Effect.ignore(io(() => rm(spec.pidFile, { force: true })));
        yield* Effect.ignore(io(() => rm(specPath, { force: true })));
        process.exit(0);
      }),
    );
  }

  process.once("SIGTERM", () => void shutdown());
  process.once("SIGINT", () => void shutdown());

  let currentDelayMs = baseRestartDelayMs;

  // oxlint-disable-next-line eslint/no-unmodified-loop-condition -- stopping is mutated asynchronously by SIGTERM/SIGINT shutdown() while awaiting
  while (!stopping) {
    const startedAt = Date.now();
    const outStream = yield* openLogStream();
    const child =
      listenFdCount > 0
        ? spawn(
            "/bin/sh",
            [
              "-c",
              `export LISTEN_FDS=${listenFdCount}; export LISTEN_PID=$$; exec "$@"`,
              "--",
              spec.command,
              ...spec.args,
            ],
            {
              cwd: spec.cwd,
              env: childEnv,
              stdio: ["ignore", outStream, outStream, ...listenFds],
            },
          )
        : spawn(spec.command, spec.args, {
            cwd: spec.cwd,
            env: childEnv,
            stdio: ["ignore", outStream, outStream],
          });
    activeChild = child;
    outStream.close();

    const childOutcome = new Promise((resolve) => {
      child.once("exit", (exitCode, exitSignal) =>
        resolve({ code: exitCode, signal: exitSignal }),
      );
      child.once("error", (error) => {
        void Effect.runPromise(
          appendLogLine(
            `[watchdog] ${spec.name} spawn error: ${error.message}`,
          ),
        );
        resolve({ code: 1, signal: null });
      });
    });
    if (child.pid !== undefined) {
      yield* writePidRecord(child.pid);
    }
    const { code, signal } = yield* io(() => childOutcome);
    activeChild = null;

    if (stopping) break;

    const uptimeMs = Date.now() - startedAt;
    if (uptimeMs >= 5_000) {
      currentDelayMs = baseRestartDelayMs;
    } else {
      currentDelayMs = Math.min(currentDelayMs * 2, maxRestartDelayMs);
    }
    restartCount += 1;
    yield* Effect.ignore(
      appendLogLine(
        code === 0 && !signal && listenFdCount > 0
          ? `[watchdog] ${spec.name} exited cleanly (idle restart); restarting in ${currentDelayMs}ms with its listening sockets held (restart #${restartCount})`
          : `[watchdog] ${spec.name} exited unexpectedly (code=${code}, signal=${signal}); restarting in ${currentDelayMs}ms (attempt #${restartCount})`,
      ),
    );
    yield* Effect.sleep(currentDelayMs);
  }
});
await Effect.runPromise(runWatchdog());
