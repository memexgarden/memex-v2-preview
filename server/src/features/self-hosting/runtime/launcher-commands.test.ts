import { execFile } from "node:child_process";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { expect, it, onTestFinished } from "vitest";
import { LAUNCHER } from "./test-core";

const run = promisify(execFile);

/** Runs a launcher step in its own process, which an unhandled error ends. */
async function createFolder() {
  const folder = await mkdtemp(path.join(tmpdir(), "memex-launcher-commands-"));
  onTestFinished(() => rm(folder, { recursive: true, force: true }));
  const launch = async (file: string, step: string) =>
    (
      await run(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import { Effect } from ${JSON.stringify(import.meta.resolve("effect"))};
           import * as launcher from ${JSON.stringify(path.join(LAUNCHER, file))};
           const outcome = await (${step}).then(() => "done", (error) => error.code ?? error.message);
           console.log(outcome);`,
        ],
        { cwd: folder },
      )
    ).stdout.trim();
  return { folder, launch };
}

const unpack = (archive: string) =>
  `launcher.unpackArchive(${JSON.stringify(archive)}, { name: "program", format: "tar.gz", stripComponents: 0 }, "target")`;

it("reports an archive that it cannot read", async () => {
  const { launch } = await createFolder();

  expect(await launch("installer.mjs", unpack("missing.tar.gz"))).toBe(
    "ENOENT",
  );
});

it("writes the exact output of a command to a file", async () => {
  const { folder, launch } = await createFolder();
  const bytes = (await readFile(process.execPath)).subarray(0, 1_000_000);
  await writeFile(path.join(folder, "bytes"), bytes);

  const outcome = await launch(
    "migration-process.mjs",
    `Effect.runPromise(launcher.runToFile("cat", ["bytes"], "output"))`,
  );

  expect(outcome).toBe("done");
  expect(bytes.equals(await readFile(path.join(folder, "output")))).toBe(true);
});

it("writes no file when the command fails", async () => {
  const { folder, launch } = await createFolder();

  const outcome = await launch(
    "migration-process.mjs",
    `Effect.runPromise(launcher.runToFile("sh", ["-c", "echo part; echo reason >&2; exit 3"], "output"))`,
  );

  expect(outcome).toMatch(/exited with 3:\nreason/);
  await expect(access(path.join(folder, "output"))).rejects.toThrow("ENOENT");
});
