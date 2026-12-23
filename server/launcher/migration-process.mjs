import { spawn } from "node:child_process";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";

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
    child.once("close", async (code) => {
      if (code !== 0) {
        reject(
          new Error(
            `${command} ${args.join(" ")} exited with ${code}${stderr ? `:\n${stderr.slice(-2000)}` : ""}`,
          ),
        );
        return;
      }
      try {
        await writeFile(outputPath, Buffer.concat(chunks), {
          mode: 0o600,
        });
        resolve();
      } catch (error) {
        reject(error);
      }
    });
  });
}

export async function waitForHttp(url, { isAlive, timeoutMs = 30_000 }) {
  const deadline = Date.now() + timeoutMs;
  while (isAlive() && Date.now() < deadline) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2_000) });
      if (res.ok) return true;
    } catch {
      // retry
    }
    await delay(250);
  }
  return false;
}

export async function waitForPg(
  pgIsReadyBin,
  config,
  { isAlive, timeoutMs = 60_000 },
) {
  const deadline = Date.now() + timeoutMs;
  while (isAlive() && Date.now() < deadline) {
    try {
      await runCommand(pgIsReadyBin, [
        "-h",
        config.pgSocketDir,
        "-p",
        String(config.ports.postgres),
        "-U",
        config.pgUser,
        "-d",
        config.pgDatabase,
      ]);
      return true;
    } catch {
      await delay(250);
    }
  }
  return false;
}

export async function withTempProcess(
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

  const stop = async () => {
    if (!isAlive()) return;
    child.kill(stopSignal);
    const deadline = Date.now() + 15_000;
    while (isAlive() && Date.now() < deadline) {
      await delay(150);
    }
    if (isAlive()) child.kill("SIGKILL");
  };

  try {
    await once(child, "spawn");
    const ready = await readyCheck(isAlive);
    if (!ready || !isAlive()) {
      throw new Error(
        `Temporary ${name} did not become ready:\n${stderr.slice(-2000)}`,
      );
    }
    log(`Temporary ${name} is ready.`);
    return await fn();
  } finally {
    await stop();
  }
}

export async function precreateMemexRoles(psqlBin, targetDbUrl) {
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
  await runCommand(psqlBin, [targetDbUrl, "-v", "ON_ERROR_STOP=1", "-c", sql]);
}
