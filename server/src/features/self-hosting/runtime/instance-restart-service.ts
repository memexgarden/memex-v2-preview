import { spawn } from "node:child_process";
import { mkdir, open } from "node:fs/promises";
import path from "node:path";
import { Effect } from "effect";
import { captureBackendSentryException } from "../../core/errors/process-error-handler";
import { attempt, attemptSync } from "../../core/utils/attempt";

// The launcher reads the env file under the caller's environment, so the
// restart child gets only these: anything else would override the new values.
const SYSTEM_ENVIRONMENT_KEYS = [
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "SHELL",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TMPDIR",
  "TZ",
  // Where the launcher finds the program binaries to start again.
  "MEMEX_LAUNCHER_CACHE_DIR",
];

// Stop, then start, with the flags the stack runs with. It waits a second so
// the HTTP response that requested it reaches the browser first.
const LAUNCHER_RESTART_SCRIPT = [
  "sleep 1",
  '"$1" "$2" stop all --mode self-hosted --env-file "$3" --home "$4" --repo-root "$5"',
  'exec "$1" "$2" start all --mode self-hosted --env-file "$3" --home "$4" --repo-root "$5"',
].join("; ");

function runCommand(
  command: string,
  args: string[],
): Effect.Effect<void, unknown> {
  return attempt(
    () =>
      new Promise<void>((resolve, reject) => {
        const child = spawn(command, args, {
          stdio: ["ignore", "ignore", "pipe"],
        });
        let stderr = "";
        child.stderr.on("data", (chunk: Buffer) => {
          stderr += chunk.toString("utf8");
        });
        child.once("error", reject);
        child.once("exit", (code) => {
          if (code === 0) resolve();
          else
            reject(
              new Error(
                `${command} exited with ${code}: ${stderr.slice(-500)}`,
              ),
            );
        });
      }),
  );
}

// Restarts every Memex service so a changed env file takes effect. The
// restart outlives this process, which it stops too.
export function createInstanceRestartService(params: {
  stateRoot: string;
  env?: NodeJS.ProcessEnv;
}) {
  const env = params.env ?? process.env;

  // The same check as the operations runner: memex.target is installed.
  const managedBySystemd = (): Effect.Effect<boolean> =>
    Effect.suspend(() =>
      process.platform === "linux"
        ? Effect.isSuccess(runCommand("systemctl", ["cat", "memex.target"]))
        : Effect.succeed(false),
    );

  const startLauncher = (input: {
    envFile: string;
    launcherHome: string;
    repoRoot: string;
    logFd: number;
  }) => {
    const child = spawn(
      "/bin/sh",
      [
        "-c",
        LAUNCHER_RESTART_SCRIPT,
        "memex-setup-restart",
        process.execPath,
        path.join(input.repoRoot, "server/launcher/cli.mjs"),
        input.envFile,
        input.launcherHome,
        input.repoRoot,
      ],
      {
        cwd: input.repoRoot,
        detached: true,
        stdio: ["ignore", input.logFd, input.logFd],
        env: Object.fromEntries(
          SYSTEM_ENVIRONMENT_KEYS.flatMap((key) =>
            env[key] === undefined ? [] : [[key, env[key]]],
          ),
        ),
      },
    );
    child.once("error", (error) => {
      void captureBackendSentryException(error, {
        context: "self-hosting:setup-restart",
      });
    });
    child.unref();
  };

  return {
    managedBySystemd,

    restart(): Effect.Effect<void, unknown> {
      return Effect.gen(function* () {
        if (yield* managedBySystemd()) {
          // The job runs inside systemd and survives this unit stopping.
          yield* runCommand("systemctl", [
            "--no-block",
            "restart",
            "memex.target",
          ]);
          return;
        }

        const envFile = env.MEMEX_ENV_FILE?.trim();
        const launcherHome = env.MEMEX_LAUNCHER_HOME?.trim();
        const repoRoot = env.MEMEX_REPO_ROOT?.trim();
        if (!envFile || !launcherHome || !repoRoot) {
          return yield* Effect.fail(
            new Error(
              "MEMEX_ENV_FILE, MEMEX_LAUNCHER_HOME and MEMEX_REPO_ROOT are required to restart the launcher",
            ),
          );
        }
        const logsDirectory = path.join(params.stateRoot, "logs");
        yield* attempt(() => mkdir(logsDirectory, { recursive: true }));
        yield* Effect.acquireUseRelease(
          attempt(() =>
            open(path.join(logsDirectory, "setup-restart.log"), "a", 0o600),
          ),
          (log) =>
            attemptSync(() =>
              startLauncher({
                envFile,
                launcherHome,
                repoRoot,
                logFd: log.fd,
              }),
            ),
          (log) => attempt(() => log.close()),
        );
      }).pipe(Effect.uninterruptible);
    },
  };
}

export type InstanceRestartService = ReturnType<
  typeof createInstanceRestartService
>;
