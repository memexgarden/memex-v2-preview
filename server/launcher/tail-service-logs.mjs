import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import process from "node:process";
import { logFilePath } from "./supervisor.mjs";

export async function tailServiceLogs({
  config,
  serviceName,
  follow = false,
  lines = 80,
}) {
  const logPath = logFilePath(config, serviceName);
  if (!existsSync(logPath)) {
    throw new Error(`No log file found for "${serviceName}" at ${logPath}`);
  }
  const args = ["-n", String(lines), ...(follow ? ["-f"] : []), logPath];
  const child = spawn("tail", args, { stdio: "inherit" });
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.once(signal, () => child.kill());
  }
  await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", resolve);
  });
}

export async function showServiceLogs({ config, serviceName, flags }) {
  await tailServiceLogs({
    config,
    serviceName,
    follow: flags.follow === true,
    lines: typeof flags.lines === "string" ? Number(flags.lines) : undefined,
  });
}
