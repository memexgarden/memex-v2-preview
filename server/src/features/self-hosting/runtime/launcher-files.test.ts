import { execFile } from "node:child_process";
import {
  mkdtemp,
  open,
  readFile,
  readdir,
  readlink,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { describe, expect, it, type TestContext } from "vitest";
import { LAUNCHER } from "./test-core";

const run = promisify(execFile);

const CONFIG = `{
  mode: "self-hosted",
  repoRoot: "${path.resolve(LAUNCHER, "../..")}",
  stateDir: ".",
  dataDir: "data",
  pgDataDir: "data",
  pgSocketDir: "socket",
  pgUser: "postgres",
  ports: { postgres: 5432 },
  credentials: {},
  env: {
    MEMEX_PITR_MODE: "archive",
    MEMEX_PITR_S3_ENDPOINT: "archive.example.com",
    PGBACKREST_REPO1_S3_BUCKET: "bucket",
    PGBACKREST_REPO1_S3_REGION: "region",
    PGBACKREST_REPO1_S3_KEY: "key",
    PGBACKREST_REPO1_S3_KEY_SECRET: "secret",
  },
}`;

/** One launcher step for each kind of file that another process reads. */
const SHARED_FILES = [
  {
    reader: "a launcher command that reads a process record",
    file: "service.json",
    write: `
      const { privateWrite } = await launcher("local-environment.mjs");
      await run(privateWrite("service.json", JSON.stringify({ args: Array(400).fill("argument") })));`,
  },
  {
    reader: "systemd that reads a unit",
    file: "memex-core.service",
    write: `
      const { writeSystemdUnits } = await launcher("systemd.mjs");
      const units = new Map([["memex-core.service", "Environment=NAME\\n".repeat(200)]]);
      await run(writeSystemdUnits({ units, outputDir: ".", log() {} }));`,
  },
  {
    reader: "pgBackRest that reads its settings",
    file: "pgbackrest.conf",
    write: `
      const { preparePostgresBackupArgs } = await launcher("backup.mjs");
      const config = ${CONFIG};
      config.env.PGBACKREST_REPO1_PATH = "/" + "archive".repeat(200);
      await run(preparePostgresBackupArgs(config));`,
  },
  {
    reader: "Caddy that reads the gateway settings",
    file: "caddy/Caddyfile",
    write: `
      const { applySelfHostedGatewayProxy } = await launcher("caddy.mjs");
      const gateway = { env: {} };
      applySelfHostedGatewayProxy(gateway, ${CONFIG}, 1);
      await run(gateway.beforeStart());`,
  },
];

async function createState({ onTestFinished }: TestContext, file: string) {
  const folder = await mkdtemp(path.join(tmpdir(), "memex-launcher-files-"));
  onTestFinished(() => rm(folder, { recursive: true, force: true }));
  const filePath = path.join(folder, file);
  /** Runs the step in its own process. */
  const launch = (write: string, before = "") =>
    run(
      "/bin/sh",
      [
        "-c",
        `${before} exec "$0" --input-type=module -e "$1"`,
        process.execPath,
        `import { Effect } from ${JSON.stringify(import.meta.resolve("effect"))};
         const launcher = (name) => import(${JSON.stringify(`${LAUNCHER}/`)} + name);
         const run = Effect.runPromise;
         ${write}`,
      ],
      { cwd: folder },
    );
  return { filePath, launch };
}

describe.concurrent.each(SHARED_FILES)("$reader", ({ file, write }) => {
  it("gets the whole old file or the whole new file", async (context) => {
    const { filePath, launch } = await createState(context, file);
    await launch(write);
    const complete = await readFile(filePath, "utf8");
    await writeFile(filePath, "the old content");
    const reader = await open(filePath);
    context.onTestFinished(() => reader.close());

    await launch(write);

    expect(await reader.readFile("utf8")).toBe("the old content");
    expect(await readFile(filePath, "utf8")).toBe(complete);
  });

  it("never gets a part of a file that could not be written", async (context) => {
    const { filePath, launch } = await createState(context, file);
    await launch(write);
    await writeFile(filePath, "the old content");
    const names = await readdir(path.dirname(filePath));

    // The operating system stops the write after the first part.
    await expect(launch(write, "ulimit -f 1;")).rejects.toThrow("EFBIG");

    expect(await readFile(filePath, "utf8")).toBe("the old content");
    expect(await readdir(path.dirname(filePath))).toEqual(names);
  });
});

// The process only says that it is root. The operating system knows the real
// account and refuses to change the owner of a file that belongs to root.
it.skipIf(process.getuid?.() === 0)(
  "gives a new file its owner, not the file that a link in its place names",
  async (context) => {
    const { filePath, launch } = await createState(context, "service.json");
    await writeFile(filePath, "{}");
    await launch(`
      const { default: fs } = await import("node:fs/promises");
      const { syncBuiltinESMExports } = await import("node:module");
      const { readdir, rm, stat, symlink } = fs;
      process.getuid = () => 0;
      fs.stat = async (name) => {
        const owner = await stat(name);
        const [temporary] = (await readdir(".")).filter((file) => file.endsWith(".tmp"));
        await rm(temporary);
        await symlink("/etc/hosts", temporary);
        return owner;
      };
      syncBuiltinESMExports();
      const { writeSharedFile } = await launcher("io.mjs");
      await run(writeSharedFile("service.json", "{}", { mode: 0o600 }));`);
    expect(await readlink(filePath)).toBe("/etc/hosts");
  },
);
