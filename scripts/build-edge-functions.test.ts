import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { syncDirectoryInPlace } from "./build-tools/sync-directory.mjs";
import { summarizeFunction } from "./edge-functions/compiled-output.mjs";

const run = promisify(execFile);
const repoRoot = fileURLToPath(new URL("..", import.meta.url));
let folder: string;

before(async () => {
  // Below the repository, so that the functions find the installed packages.
  await mkdir(path.join(repoRoot, "build"), { recursive: true });
  folder = await mkdtemp(path.join(repoRoot, "build/functions-test-"));
});

after(() => rm(folder, { recursive: true, force: true }));

test("each function of the manifest loads from the folder that the server uses", async () => {
  await run(
    process.execPath,
    [
      "scripts/build-tools/build-self-hosted-runtime.mjs",
      "--development",
      "--functions-only",
    ],
    {
      cwd: repoRoot,
      env: { ...process.env, MEMEX_SELF_HOSTED_RUNTIME_OUT_DIR: folder },
    },
  );
  const served = path.join(folder, "functions");
  const readManifest = async (file: string) =>
    JSON.parse(await readFile(path.join(served, file), "utf8")) as {
      functions: { slug: string; verify_jwt: boolean }[];
    };
  const all = await readManifest("manifest.json");
  const tiers = [
    ...(await readManifest("always-on/manifest.json")).functions,
    ...(await readManifest("serverless/manifest.json")).functions,
  ];
  assert.deepEqual(
    tiers.map(({ slug }) => slug).sort(),
    all.functions.map(({ slug }) => slug).sort(),
  );

  const load = `
    const failed = [];
    for (const [slug, isProtected] of JSON.parse(process.argv[1])) {
      const url = (file) => ${JSON.stringify(pathToFileURL(served).href)} + "/functions/" + slug + "/" + file;
      const entry = await import(url("index.mjs"));
      const handler = isProtected ? await import(url("handler.mjs")) : entry;
      const guarded = typeof entry.handleProtectedRequest === "function";
      if (typeof handler.default !== "function" || guarded !== isProtected)
        failed.push(slug);
    }
    process.stdout.write(JSON.stringify(failed));
    process.exit(0);`;
  const { stdout } = await run(process.execPath, [
    "--input-type=module",
    "--eval",
    load,
    JSON.stringify(
      all.functions.map(({ slug, verify_jwt }) => [slug, verify_jwt]),
    ),
  ]);
  assert.deepEqual(JSON.parse(stdout), []);
});

test("a function that imports the entry of another one fails the build", () => {
  const output = (files: string[]) => ({
    exports: ["default"],
    files,
    packages: [],
  });
  const outputs = new Map([
    ["prices/index.mjs", output(["_chunks/shared.mjs"])],
    ["_chunks/shared.mjs", output(["emoji-data/index.mjs"])],
    ["emoji-data/index.mjs", output([])],
  ]);
  const summarize = (entry: string) =>
    summarizeFunction({ entry, outputs, specifiers: new Map() });

  assert.throws(
    () => summarize("prices/index.mjs"),
    /must not import the function emoji-data/,
  );
  assert.deepEqual(summarize("emoji-data/index.mjs").files, [
    "emoji-data/index.mjs",
  ]);
});

test("a sync keeps old chunks until each new function is in place", async () => {
  const source = await mkdtemp(path.join(tmpdir(), "memex-sync-source-"));
  const target = await mkdtemp(path.join(tmpdir(), "memex-sync-target-"));
  const write = async (root: string, files: Record<string, string>) => {
    for (const [file, text] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(root, file)), { recursive: true });
      await writeFile(path.join(root, file), text);
    }
  };
  try {
    await write(target, {
      "functions/_chunks/old.mjs": "old",
      "functions/prices/index.mjs": "old",
      "functions/retired/index.mjs": "old",
      "manifest.json": "old",
    });
    // The copy of this function fails, as it does on a full disk.
    await write(source, {
      "functions/_chunks/new.mjs": "new",
      "manifest.json": "new",
    });
    await write(target, { "functions/blocked/index.mjs/file": "old" });
    await write(source, { "functions/blocked/index.mjs": "new" });

    await assert.rejects(syncDirectoryInPlace(source, target));
    const exists = (file: string) =>
      stat(path.join(target, file)).then(
        () => true,
        () => false,
      );
    assert.equal(await exists("functions/_chunks/old.mjs"), true);
    assert.equal(await exists("functions/_chunks/new.mjs"), true);
    assert.equal(
      await readFile(path.join(target, "manifest.json"), "utf8"),
      "old",
    );

    await rm(path.join(target, "functions/blocked"), { recursive: true });
    await syncDirectoryInPlace(source, target);
    assert.deepEqual((await readdir(path.join(target, "functions"))).sort(), [
      "_chunks",
      "blocked",
    ]);
    assert.deepEqual(await readdir(path.join(target, "functions/_chunks")), [
      "new.mjs",
    ]);
  } finally {
    await rm(source, { recursive: true, force: true });
    await rm(target, { recursive: true, force: true });
  }
});
