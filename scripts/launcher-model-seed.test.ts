import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Effect } from "effect";
import { seedLocalDatabase } from "../server/launcher/prepare-local.mjs";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const capture = path.join(
  repoRoot,
  "server/services/railway/provider-runtime/src/features/provider-models/logic/__fixtures__/shared-catalogs-capture.json",
);

test("the model seed uses the psql of the launcher when the PATH has none", async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "model-seed-"));
  const { PATH, NODE_OPTIONS } = process.env;
  t.after(() => {
    process.env.PATH = PATH;
    if (NODE_OPTIONS === undefined) delete process.env.NODE_OPTIONS;
    else process.env.NODE_OPTIONS = NODE_OPTIONS;
    rmSync(dir, { recursive: true, force: true });
  });

  const received = path.join(dir, "received.sql");
  const psqlBin = path.join(dir, "launcher-psql");
  writeFileSync(psqlBin, `#!/bin/sh\nexec /bin/cat > "${received}"\n`, {
    mode: 0o755,
  });
  // The seed runs as its own process, so the recorded answer is preloaded.
  const replay = path.join(dir, "replay.mjs");
  writeFileSync(
    replay,
    `import { readFileSync } from "node:fs";
     const { openRouterModel } = JSON.parse(readFileSync(${JSON.stringify(capture)}, "utf8"));
     globalThis.fetch = async (url) => {
       if (!String(url).startsWith("https://openrouter.ai/api/v1/models?"))
         throw new Error("No recording for " + url);
       return Response.json({ data: [openRouterModel] });
     };`,
  );
  process.env.PATH = path.join(dir, "empty");
  process.env.NODE_OPTIONS = `--import=${pathToFileURL(replay).href}`;

  await Effect.runPromise(
    seedLocalDatabase(
      {
        repoRoot,
        nodeBin: process.execPath,
        localDbConfig: {},
        superuserDatabaseUrl: "postgresql://postgres@127.0.0.1:1/postgres",
        objectStorage: { backend: "posix", posix: { dir }, bucket: "memex" },
      },
      psqlBin,
      () => {},
    ),
  );

  const { openRouterModel } = JSON.parse(readFileSync(capture, "utf8"));
  assert.ok(readFileSync(received, "utf8").includes(`'${openRouterModel.id}'`));
});
