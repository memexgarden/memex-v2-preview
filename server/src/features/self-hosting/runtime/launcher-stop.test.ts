import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { describe, expect, it, type TestContext } from "vitest";
import { getFreePort } from "../../../../../testing/e2e/pglite/free-port";
import { LAUNCHER } from "./test-core";

const run = promisify(execFile);
const cli = path.join(LAUNCHER, "cli.mjs");

/** Outlasts the 15 seconds that every other service gets. */
const STOP_MS = 17_000;

const SLOW_RUNTIME = `
const { appendFileSync } = require("node:fs");
const log = (line) => appendFileSync(process.env.PROVIDER_RUNTIME_STOP_LOG, line + "\\n");
require("node:http")
  .createServer((request, response) => response.end("ok"))
  .listen(process.env.LISTEN_FDS ? { fd: 3 } : { port: Number(process.env.PORT), host: "127.0.0.1" });
process.once("SIGTERM", () => {
  log("stopping");
  setTimeout(() => { log("saved"); process.exit(0); }, ${STOP_MS});
});
`;

/** The real launcher with a provider runtime that needs a long stop. */
async function createInstallation(
  { onTestFinished }: TestContext,
  settings: Record<string, string> = {},
) {
  const home = await mkdtemp(path.join(tmpdir(), "memex-launcher-stop-"));
  const stopLog = path.join(home, "stop.log");
  const envFile = path.join(home, "memex.env");
  const port = await getFreePort();
  await mkdir(path.join(home, "runtime"));
  await writeFile(path.join(home, "runtime/provider-runtime.js"), SLOW_RUNTIME);
  const values = {
    MEMEX_RUNTIME_ROOT: home,
    MEMEX_PROVIDER_RUNTIME_PORT: String(port),
    PROVIDER_RUNTIME_STOP_LOG: stopLog,
    JWT_SECRET: randomUUID() + randomUUID(),
    SERVICE_ROLE_KEY: randomUUID(),
    POSTGRES_PASSWORD: randomUUID(),
    ...settings,
  };
  await writeFile(
    envFile,
    Object.entries(values)
      .map(([name, value]) => `${name}=${value}\n`)
      .join(""),
  );
  const options = ["--mode", "self-hosted", "--home", home];
  const args = (...command: string[]) => [
    cli,
    ...command,
    ...options,
    "--env-file",
    envFile,
  ];
  const env = { HOME: home, PATH: process.env.PATH };
  const launch = async (...command: string[]) =>
    (await run(process.execPath, args(...command), { env })).stdout;
  onTestFinished(async () => {
    await launch("stop", "provider-runtime");
    await rm(home, { recursive: true, force: true });
  });
  return {
    args,
    env,
    launch,
    askRuntime: async () =>
      (await fetch(`http://127.0.0.1:${port}/health`)).text(),
    readStop: () => readFile(stopLog, "utf8"),
  };
}

describe.concurrent("a provider runtime that needs a long stop", () => {
  it("finishes when the launcher stops it", async (context) => {
    const { launch, readStop } = await createInstallation(context);
    await launch("start", "provider-runtime", "--no-deps");

    await launch("stop", "provider-runtime");

    expect(await readStop()).toBe("stopping\nsaved\n");
  }, 60_000);

  it("finishes when the foreground supervisor stops", async (context) => {
    const { args, askRuntime, env, readStop } =
      await createInstallation(context);
    const supervisor = spawn(
      process.execPath,
      args("start", "provider-runtime", "--no-deps", "--foreground"),
      { env, stdio: "ignore" },
    );
    const exited = once(supervisor, "exit");
    // The stop command cannot find a foreground supervisor.
    context.onTestFinished(async () => {
      supervisor.kill("SIGTERM");
      await exited;
    }, 30_000);
    await expect.poll(askRuntime, { timeout: 20_000 }).toBe("ok");

    supervisor.kill("SIGTERM");

    expect(await exited).toEqual([0, null]);
    expect(await readStop()).toBe("stopping\nsaved\n");
  }, 60_000);

  it("finishes when the idle-sleep activator stops", async (context) => {
    const { askRuntime, launch, readStop } = await createInstallation(context, {
      MEMEX_IDLE_SLEEP_MINUTES: "5",
    });
    await launch("start", "provider-runtime", "--no-deps");
    expect(await askRuntime()).toBe("ok");

    await launch("stop", "provider-runtime");

    expect(await readStop()).toBe("stopping\nsaved\n");
  }, 60_000);

  it("gets more time from systemd than from the launcher", async (context) => {
    const { launch } = await createInstallation(context);

    const units = await launch(
      "systemd",
      "render",
      "postgres",
      "core",
      "provider-runtime",
    );

    expect(
      [
        ...units.matchAll(
          /Description=Memex (\S+) service\n[^#]*?TimeoutStopSec=(\d+)s/g,
        ),
      ].map(([, name, seconds]) => [name, Number(seconds)]),
    ).toEqual([
      ["postgres", 120],
      ["core", 30],
      ["provider-runtime", 75],
    ]);
  }, 60_000);
});
