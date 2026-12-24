import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));

// The release uploads only these folders to build the service, without tests.
const UPLOADED = [
  "common/",
  "server/launcher/",
  "server/services/railway/provider-runtime/",
];
const LEFT_OUT = /\/testing\/|\/(test-)?fixtures\/|\.test\.tsx?$/;

test("the provider runtime build reads only files that the release uploads", () => {
  const { scripts } = JSON.parse(
    readFileSync(path.join(repoRoot, "package.json"), "utf8"),
  );
  const project = / --project (\S+)/.exec(
    scripts["railway:build:provider-runtime"],
  )?.[1];
  assert.ok(project, "the build must name its TypeScript project");

  const files = execFileSync(
    path.join(repoRoot, "node_modules/.bin/tsc"),
    ["--listFilesOnly", "--project", project],
    { cwd: repoRoot, encoding: "utf8" },
  )
    .split("\n")
    .filter((file) => file && !file.includes("/node_modules/"))
    .map((file) => path.relative(repoRoot, file).replaceAll(path.sep, "/"));

  assert.ok(files.some((file) => file.endsWith("src/server.ts")));
  assert.deepEqual(
    files.filter(
      (file) =>
        LEFT_OUT.test(file) ||
        !UPLOADED.some((folder) => file.startsWith(folder)),
    ),
    [],
  );
});
