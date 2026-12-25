/* oxlint-disable no-console */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import {
  appendFile,
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { npmDependency } from "../../edge-functions/runtime-dependencies.mjs";
import { stageCompiledFunctions } from "../stage-compiled-functions.mjs";
import { assertKnownTargetId } from "./targets.mjs";

const defaultRepoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);

export const PREBUILT_ARTIFACT_BY_TARGET = Object.freeze({
  web: "web-dist.tar.gz",
  "backend-functions-always-on": "functions-always-on.tar.gz",
  "backend-functions-serverless": "functions-serverless.tar.gz",
});

export function parseTargetList(raw) {
  if (!raw) return [];
  const trimmed = raw.trim();
  if (!trimmed) return [];
  let ids;
  if (trimmed.startsWith("{")) {
    ids = Object.keys(JSON.parse(trimmed));
  } else if (trimmed.startsWith("[")) {
    ids = JSON.parse(trimmed);
  } else {
    ids = trimmed
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
  }
  const unique = [...new Set(ids)];
  for (const id of unique) {
    assertKnownTargetId(id);
  }
  return unique;
}

export function selectPrebuiltTargets(targetIds) {
  return targetIds.filter((id) => id in PREBUILT_ARTIFACT_BY_TARGET);
}

function sha256File(filePath) {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function tarDirectory(sourceDir, archivePath) {
  execFileSync("tar", ["-czf", archivePath, "-C", sourceDir, "."], {
    env: { ...process.env, COPYFILE_DISABLE: "1" },
    stdio: "inherit",
  });
}

async function prepareFunctionSources({ repoRoot, revision, tempDir, functions }) {
  const archive = path.join(tempDir, "source.tar");
  execFileSync(
    "git",
    [
      "archive",
      "--format=tar",
      "--output",
      archive,
      revision,
      "--",
      "package.json",
      "server/package.json",
      "server/src",
      "common/src",
      "server/functions",
      "scripts/build-tools/build-edge-functions.mjs",
      "scripts/edge-functions",
      "client/touchpoints/self-hosting/runtime-dependencies/package.json",
    ],
    { cwd: repoRoot },
  );
  execFileSync("tar", ["-xf", archive, "-C", tempDir]);
  await rm(archive);
  for (const directory of ["node_modules", "server/node_modules"]) {
    await symlink(
      path.join(repoRoot, directory),
      path.join(tempDir, directory),
      "dir",
    );
  }
  execFileSync(
    process.execPath,
    [
      "scripts/build-tools/build-edge-functions.mjs",
      ...functions.map(({ slug }) => slug),
    ],
    {
      cwd: tempDir,
      env: { ...process.env, MEMEX_SERVER_ROOT: "" },
      stdio: "inherit",
    },
  );
}

async function writeFunctionsPackage({
  repoRoot,
  stageDir,
  functions,
  dependencies,
}) {
  const packages = { ...dependencies };
  if (functions.some(({ verify_jwt }) => verify_jwt)) {
    const { name, pin } = npmDependency("npm:@supabase/supabase-js", true);
    if (packages[name] && packages[name] !== pin) {
      throw new Error(`Conflicting versions of ${name}`);
    }
    packages[name] = pin;
  }
  const { packageManager } = JSON.parse(
    await readFile(path.join(repoRoot, "package.json"), "utf8"),
  );
  const manifest = {
    name: "memex-railway-functions",
    private: true,
    type: "module",
    engines: { node: ">=24 <25" },
    packageManager,
    dependencies: Object.fromEntries(Object.entries(packages).sort()),
  };
  await writeFile(
    path.join(stageDir, "package.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  await cp(
    path.join(
      repoRoot,
      "client/touchpoints/self-hosting/runtime-dependencies/pnpm-lock.yaml",
    ),
    path.join(stageDir, "pnpm-lock.yaml"),
  );
  execFileSync(
    "pnpm",
    [
      "install",
      "--lockfile-only",
      "--no-frozen-lockfile",
      "--ignore-scripts",
      "--ignore-workspace",
      "--prefer-offline",
    ],
    { cwd: stageDir, stdio: ["ignore", "pipe", "inherit"] },
  );
}

async function buildFunctionsArchive({ repoRoot, revision, tier, outPath }) {
  const multiRegionConfig = { "europe-west4-drams3a": { numReplicas: 1 } };
  const runtimeDir = path.join(repoRoot, "server/services/railway/functions");
  const config = execFileSync(
    "git",
    ["show", `${revision}:server/functions/functions.json`],
    { cwd: repoRoot, encoding: "utf8" },
  );
  const supported = new Map();
  for (const [slug, settings] of Object.entries(
    JSON.parse(config).functions ?? {},
  )) {
    if (settings.enabled === false) continue;
    if (
      !/^[a-z0-9][a-z0-9-]*$/.test(slug) ||
      (settings.verify_jwt != null && typeof settings.verify_jwt !== "boolean")
    ) {
      throw new Error(`Invalid function config for ${slug}`);
    }
    supported.set(slug, settings.verify_jwt !== false);
  }
  if (!supported.size) {
    throw new Error("No supported functions found in server/functions/functions.json");
  }
  const inventory = [...supported].map(([slug, verify_jwt]) => ({
    slug,
    verify_jwt,
    version: revision,
    entrypoint_path: "index.js",
  }));
  const alwaysOn = new Set(
    JSON.parse(await readFile(path.join(runtimeDir, "always-on.json"), "utf8")),
  );
  for (const slug of alwaysOn) {
    if (!supported.has(slug)) {
      throw new Error(`Always-on function missing from functions.json: ${slug}`);
    }
  }
  const functions = inventory.filter(
    ({ slug }) => alwaysOn.has(slug) === (tier === "always-on"),
  );
  if (!functions.length) {
    throw new Error(`No functions assigned to ${tier}`);
  }

  const manifest = {
    tier,
    sourceCommit: revision,
    snapshot: createHash("sha256")
      .update(
        JSON.stringify(
          inventory
            .map(({ slug, version }) => [slug, version, null])
            .sort(),
        ),
      )
      .digest("hex"),
    functions: functions.map(({ slug, version, verify_jwt }) => ({
      slug,
      version,
      verify_jwt,
    })),
  };

  const stageDir = await mkdtemp(
    path.join(tmpdir(), `memex-railway-functions-${tier}-`),
  );
  const sourceDir = await mkdtemp(path.join(tmpdir(), "memex-railway-source-"));
  try {
    await prepareFunctionSources({
      repoRoot,
      revision,
      tempDir: sourceDir,
      functions,
    });
    const functionsRuntimeDir = path.join(stageDir, "runtime/functions");
    await mkdir(functionsRuntimeDir, { recursive: true });
    const { dependencies } = await stageCompiledFunctions({
      serverRoot: path.join(sourceDir, "server"),
      stageDir: functionsRuntimeDir,
      functions,
    });
    await writeFunctionsPackage({
      repoRoot,
      stageDir: functionsRuntimeDir,
      functions,
      dependencies,
    });
    for (const { slug, verify_jwt } of functions) {
      if (!verify_jwt) continue;
      const directory = path.join(functionsRuntimeDir, "functions", slug);
      const entry = path.join(directory, "index.mjs");
      await rename(entry, path.join(directory, "handler.mjs"));
      await writeFile(
        entry,
        [
          "export async function handleProtectedRequest(request, verifyRequest) {",
          "    const rejection = await verifyRequest(request)",
          "    if (rejection) return rejection",
          "    const { default: handler } = await import('./handler.mjs')",
          "    return handler(request)",
          "}",
          "",
        ].join("\n"),
      );
    }
    const { build: esbuild } = await import("esbuild");
    await esbuild({
      entryPoints: [path.join(runtimeDir, "server.mjs")],
      outfile: path.join(functionsRuntimeDir, "server.mjs"),
      bundle: true,
      format: "esm",
      platform: "node",
      target: "node24",
    });
    await writeFile(
      path.join(functionsRuntimeDir, "manifest.json"),
      JSON.stringify(manifest, null, 2),
    );
    await cp(
      path.join(repoRoot, "server/launcher"),
      path.join(stageDir, "server/launcher"),
      { recursive: true },
    );
    await mkdir(path.join(stageDir, "server/services/railway/auth"), {
      recursive: true,
    });
    await copyFile(
      path.join(repoRoot, "server/services/railway/auth/credential.mjs"),
      path.join(stageDir, "server/services/railway/auth/credential.mjs"),
    );

    const startCommand = `/bin/sh server/launcher/exec.sh functions-${tier} --mode railway --service-env-only --cache-dir /app/.memex-programs`;
    const railpack = JSON.parse(
      await readFile(path.join(runtimeDir, "railpack.json"), "utf8"),
    );
    railpack.deploy = { ...railpack.deploy, startCommand };
    const { packageManager } = JSON.parse(
      await readFile(path.join(repoRoot, "package.json"), "utf8"),
    );
    railpack.packages = {
      ...railpack.packages,
      pnpm: packageManager.split("@")[1].split("+")[0],
    };
    const buildCommands = [
      "...",
      "pnpm --dir runtime/functions install --frozen-lockfile --prod --ignore-scripts --ignore-workspace",
    ];
    if (
      existsSync(path.join(stageDir, "server/launcher/package.json")) &&
      existsSync(path.join(stageDir, "server/launcher/pnpm-lock.yaml"))
    ) {
      buildCommands.push(
        "pnpm --dir server/launcher install --frozen-lockfile --prod --ignore-scripts --ignore-workspace",
      );
    }
    railpack.steps = {
      ...railpack.steps,
      build: { commands: buildCommands },
    };
    await writeFile(
      path.join(stageDir, "railpack.json"),
      `${JSON.stringify(railpack, null, 2)}\n`,
    );
    await writeFile(
      path.join(stageDir, "package.json"),
      `${JSON.stringify(
        {
          name: `memex-railway-functions-${tier}`,
          private: true,
          type: "module",
          engines: { node: ">=24 <25" },
          packageManager,
        },
        null,
        2,
      )}\n`,
    );
    await writeFile(
      path.join(stageDir, "railway.json"),
      JSON.stringify(
        {
          $schema: "https://railway.com/railway.schema.json",
          build: { builder: "RAILPACK" },
          deploy: {
            startCommand,
            multiRegionConfig,
            sleepApplication: tier === "serverless",
            healthcheckPath: "/ping",
            healthcheckTimeout: 120,
            drainingSeconds: 60,
            restartPolicyType: tier === "always-on" ? "ALWAYS" : "ON_FAILURE",
          },
        },
        null,
        2,
      ),
    );
    tarDirectory(stageDir, outPath);
  } finally {
    await rm(stageDir, { recursive: true, force: true });
    await rm(sourceDir, { recursive: true, force: true });
  }
}

function buildWebArchive({ repoRoot, outPath }) {
  execFileSync("pnpm", ["run", "build:web"], {
    cwd: repoRoot,
    env: { ...process.env, CF_PAGES: "1" },
    stdio: "inherit",
  });
  const distDir = path.join(repoRoot, "dist/client/web");
  if (!existsSync(distDir)) {
    throw new Error(`Expected built web bundle at ${distDir}`);
  }
  tarDirectory(distDir, outPath);
}

function parseCliArgs(argv) {
  const parsed = {
    targets: "",
    outDir: null,
    ref: "HEAD",
    githubOutput: null,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--targets") {
      parsed.targets = argv[++index] ?? "";
    } else if (arg === "--out") {
      parsed.outDir = argv[++index] ?? null;
    } else if (arg === "--ref") {
      parsed.ref = argv[++index] ?? "HEAD";
    } else if (arg === "--github-output") {
      parsed.githubOutput = argv[++index] ?? null;
    } else if (arg === "--help" || arg === "-h") {
      console.error(
        "Usage: node scripts/deploy/release/build-hosted-artifacts.mjs --targets <csv|json> --out <dir> [--ref <sha>] [--github-output <path>]",
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return parsed;
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const args = parseCliArgs(process.argv.slice(2));
  if (!args.outDir) {
    throw new Error("Provide --out <dir>");
  }
  const requestedTargets = parseTargetList(args.targets);
  const prebuiltTargets = selectPrebuiltTargets(requestedTargets);
  const revision = execFileSync("git", ["rev-parse", "--verify", args.ref], {
    cwd: defaultRepoRoot,
    encoding: "utf8",
  }).trim();

  await mkdir(args.outDir, { recursive: true });
  const manifest = {};

  for (const targetId of prebuiltTargets) {
    const filename = PREBUILT_ARTIFACT_BY_TARGET[targetId];
    const outPath = path.join(args.outDir, filename);
    console.log(`[hosted-artifacts] building ${targetId} -> ${filename}`);
    if (targetId === "web") {
      buildWebArchive({ repoRoot: defaultRepoRoot, outPath });
    } else if (targetId === "backend-functions-always-on") {
      await buildFunctionsArchive({
        repoRoot: defaultRepoRoot,
        revision,
        tier: "always-on",
        outPath,
      });
    } else if (targetId === "backend-functions-serverless") {
      await buildFunctionsArchive({
        repoRoot: defaultRepoRoot,
        revision,
        tier: "serverless",
        outPath,
      });
    }
    const digest = sha256File(outPath);
    const sizeMb = (statSync(outPath).size / 1024 / 1024).toFixed(1);
    console.log(`[hosted-artifacts] ${filename}: ${sizeMb} MB sha256=${digest}`);
    manifest[filename] = digest;
  }

  const hasArtifacts = Object.keys(manifest).length > 0;
  if (hasArtifacts) {
    await writeFile(
      path.join(args.outDir, "manifest.json"),
      `${JSON.stringify({ sha: revision, artifacts: manifest }, null, 2)}\n`,
    );
  }
  if (args.githubOutput) {
    await appendFile(
      args.githubOutput,
      [
        `has_artifacts=${hasArtifacts ? "true" : "false"}`,
        `artifact_manifest=${JSON.stringify(manifest)}`,
      ].join("\n") + "\n",
    );
  }
  console.log(JSON.stringify({ sha: revision, artifacts: manifest }, null, 2));
}
