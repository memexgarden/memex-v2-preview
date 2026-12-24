import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Effect } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";
import { createInstanceRestartService } from "./instance-restart-service";

it("stops and starts the launcher without the old settings of this process", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "memex-restart-"));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, "server/launcher"), { recursive: true });
  await writeFile(
    path.join(root, "server/launcher/cli.mjs"),
    "console.log(process.argv[2], process.argv.at(-1), process.env.SITE_URL);",
  );
  await writeFile(path.join(root, "memex.env"), "");
  const { PATH } = process.env;
  // Without this, the test would restart a Memex that systemd runs here.
  vi.stubEnv("PATH", root);
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  const service = createInstanceRestartService({
    stateRoot: root,
    env: {
      PATH,
      MEMEX_ENV_FILE: path.join(root, "memex.env"),
      MEMEX_LAUNCHER_HOME: root,
      MEMEX_REPO_ROOT: root,
      SITE_URL: "https://old.example.com",
    },
  });

  await Effect.runPromise(service.restart());

  await expect
    .poll(() => readFile(path.join(root, "logs/setup-restart.log"), "utf8"), {
      timeout: 10_000,
    })
    .toBe(`stop ${root} undefined\nstart ${root} undefined\n`);
});
