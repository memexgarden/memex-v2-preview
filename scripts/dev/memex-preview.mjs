import { execFileSync } from "node:child_process";
import { randomInt } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import process from "node:process";
import { loadLauncherConfig } from "../../server/launcher/config.mjs";
import { PROXIED_BACKEND_PORT_SPECS } from "../../server/launcher/socket-sleep.mjs";

function available(port) {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", (error) => {
      if (error.code === "EADDRINUSE") resolve(false);
      else reject(error);
    });
    server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
  });
}

const stateFile = ".cache/memex-preview.json";
const previous = existsSync(stateFile)
  ? JSON.parse(readFileSync(stateFile, "utf8"))
  : null;
if (previous) {
  if (
    !Number.isInteger(previous.offset) ||
    previous.offset < 4000 ||
    previous.offset >= 10000 ||
    !Number.isInteger(previous.pid) ||
    previous.pid <= 0
  ) {
    throw new Error("Invalid local preview state.");
  }
  let running = true;
  try {
    process.kill(previous.pid, 0);
  } catch (error) {
    if (error.code !== "ESRCH") throw error;
    running = false;
  }
  if (running) {
    const url = `http://localhost:${3002 + previous.offset}/`;
    const gateway = `http://127.0.0.1:${8787 + previous.offset}/api/__health`;
    const [page, health] = await Promise.all(
      [url, gateway].map((target) =>
        globalThis.fetch(target, {
          signal: globalThis.AbortSignal.timeout(5000),
        }),
      ),
    );
    const status = await health.json();
    if (
      !page.ok ||
      !health.ok ||
      !status.ok ||
      status.mode !== "public-gateway"
    ) {
      throw new Error(
        "The preview process is running but not ready. Check its startup output.",
      );
    }
    process.stdout.write(`[dev] Web app ready at ${url}\n`);
    process.exit(0);
  }
}

process.env.MEMEX_LAUNCHER_ISOLATED_ENV = "true";
process.env.MEMEX_LAUNCHER_MODE = "local";
execFileSync("pnpm", ["install", "--frozen-lockfile"], { stdio: "inherit" });

// Keep the same ports across restarts. The launcher can still be serving
// this worktree's database after the web watchers exit.
async function chooseOffset() {
  if (previous) return previous.offset;
  for (let attempt = 0; attempt < 32; attempt++) {
    const offset = randomInt(4000, 10000);
    // Browsers block port 10080.
    if (3002 + offset === 10080) continue;
    const { ports } = await loadLauncherConfig({ portOffset: offset });
    const proxiedBackendPorts = Object.values(PROXIED_BACKEND_PORT_SPECS).map(
      (spec) => spec.base + offset,
    );
    const checks = [
      3002 + offset,
      5369 + offset,
      ...Object.values(ports),
      ...proxiedBackendPorts,
    ];
    if ((await Promise.all(checks.map(available))).every(Boolean))
      return offset;
  }
  throw new Error("No free set of development ports found.");
}

const offset = await chooseOffset();
const webPort = 3002 + offset;
const gatewayPort = 8787 + offset;
if (
  previous &&
  (!(await available(webPort)) || !(await available(gatewayPort)))
) {
  throw new Error(
    "The saved preview ports are occupied. Check this worktree’s running processes.",
  );
}
Object.assign(process.env, {
  MEMEX_WEB_PORT: String(webPort),
  MEMEX_PUBLIC_GATEWAY_PORT: String(gatewayPort),
  MEMEX_LAUNCHER_PORT_OFFSET: String(offset),
  APP_ORIGIN: `http://localhost:${webPort}`,
  ALLOWED_PARENT_ORIGINS: `http://localhost:${webPort},http://127.0.0.1:${webPort}`,
});
mkdirSync(".cache", { recursive: true });
writeFileSync(stateFile, JSON.stringify({ offset, pid: process.pid }));
// Auth and storage have independent lockfiles outside the pnpm workspace.
execFileSync(
  process.execPath,
  ["server/launcher/cli.mjs", "install", "node-deps"],
  { stdio: "inherit" },
);
execFileSync(process.execPath, ["server/launcher/cli.mjs", "up"], {
  stdio: "inherit",
});
await import("./run-local-dev-processes.mjs");
