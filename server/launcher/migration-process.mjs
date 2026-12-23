import { Effect } from "effect";
import { io, guarded } from "./io.mjs";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import process from "node:process";

export function runCommand(
  command,
  args,
  { cwd, env = {}, inherit = false } = {},
) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env: { ...process.env, ...env },
      stdio: inherit ? "inherit" : ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    if (!inherit) {
      child.stdout.on("data", (chunk) => {
        stdout += chunk.toString("utf8");
      });
      child.stderr.on("data", (chunk) => {
        stderr += chunk.toString("utf8");
      });
    }
    child.once("error", reject);
    child.once("close", (code) => {
      if (code === 0) resolve({ stdout, stderr });
      else {
        reject(
          new Error(
            `${command} ${args.join(" ")} exited with ${code}${stderr ? `:\n${stderr.slice(-2000)}` : ""}`,
          ),
        );
      }
    });
  });
}

export function runToFile(command, args, outputPath, { cwd, env = {} } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const chunks = [];
    let stderr = "";
    child.stdout.on("data", (chunk) => chunks.push(chunk));
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });
    child.once("error", reject);
    child.once("close", (code) =>
      Effect.runPromise(
        Effect.gen(function* () {
          if (code !== 0) {
            reject(
              new Error(
                `${command} ${args.join(" ")} exited with ${code}${stderr ? `:\n${stderr.slice(-2000)}` : ""}`,
              ),
            );
            return;
          }
          try {
            yield* guarded(
              io(() =>
                writeFile(outputPath, Buffer.concat(chunks), {
                  mode: 0o600,
                }),
              ),
            );
            resolve();
          } catch (error) {
            reject(error);
          }
        }),
      ),
    );
  });
}

export const waitForHttp = Effect.fnUntraced(function* (
  url,
  { isAlive, timeoutMs = 30_000 },
) {
  const deadline = Date.now() + timeoutMs;
  while (isAlive() && Date.now() < deadline) {
    try {
      const res = yield* guarded(
        io((signal) =>
          fetch(url, {
            signal: AbortSignal.any([signal, AbortSignal.timeout(2_000)]),
          }),
        ),
      );
      if (res.ok) return true;
    } catch {
      // retry
    }
    yield* Effect.sleep(250);
  }
  return false;
});

export const waitForPg = Effect.fnUntraced(function* (
  pgIsReadyBin,
  config,
  { isAlive, timeoutMs = 60_000 },
) {
  const deadline = Date.now() + timeoutMs;
  while (isAlive() && Date.now() < deadline) {
    try {
      yield* guarded(
        io(() =>
          runCommand(pgIsReadyBin, [
            "-h",
            config.pgSocketDir,
            "-p",
            String(config.ports.postgres),
            "-U",
            config.pgUser,
            "-d",
            config.pgDatabase,
          ]),
        ),
      );
      return true;
    } catch {
      yield* Effect.sleep(250);
    }
  }
  return false;
});

export const withTempProcess = Effect.fnUntraced(function* (
  command,
  args,
  { env, readyCheck, stopSignal = "SIGTERM", log, name },
  fn,
) {
  const child = spawn(command, args, {
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr += chunk.toString("utf8");
  });

  const isAlive = () =>
    child.pid !== undefined &&
    child.exitCode === null &&
    child.signalCode === null;

  const stop = Effect.fnUntraced(function* () {
    if (!isAlive()) return;
    child.kill(stopSignal);
    const deadline = Date.now() + 15_000;
    while (isAlive() && Date.now() < deadline) {
      yield* Effect.sleep(150);
    }
    if (isAlive()) child.kill("SIGKILL");
  });

  return yield* Effect.ensuring(
    Effect.gen(function* () {
      yield* io(() => once(child, "spawn"));
      const ready = yield* readyCheck(isAlive);
      if (!ready || !isAlive()) {
        return yield* Effect.fail(
          new Error(
            `Temporary ${name} did not become ready:\n${stderr.slice(-2000)}`,
          ),
        );
      }
      log(`Temporary ${name} is ready.`);
      return yield* fn();
    }),
    stop(),
  );
});

export const precreateMemexRoles = Effect.fnUntraced(
  function* (psqlBin, targetDbUrl) {
    // Ensure standard Memex/Supabase roles exist before pg_restore so GRANT and
    // RLS POLICY statements referencing them succeed on a freshly initialized cluster.
    const sql = `
DO $$
DECLARE
    role_name text;
BEGIN
    FOREACH role_name IN ARRAY ARRAY[
        'anon',
        'authenticated',
        'service_role',
        'authenticator',
        'memex_auth_service',
        'supabase_admin',
        'supabase_auth_admin',
        'supabase_storage_admin',
        'supabase_realtime_admin',
        'dashboard_user',
        'pgbouncer'
    ] LOOP
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
            EXECUTE format('CREATE ROLE %I NOLOGIN', role_name);
        END IF;
    END LOOP;
END
$$;
`;
    yield* io(() =>
      runCommand(psqlBin, [targetDbUrl, "-v", "ON_ERROR_STOP=1", "-c", sql]),
    );
  },
);
