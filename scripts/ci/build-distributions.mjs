/* oxlint-disable no-console -- The command reports its builds in the terminal. */
// Builds each distribution whose inputs differ from a base commit, as the
// "Distribution builds" job of .github/workflows/ci.yml does. It needs no
// credential and publishes nothing.
//
//   node scripts/ci/build-distributions.mjs --base <ref>    build what changed
//   node scripts/ci/build-distributions.mjs --targets sdk,extension
//   node scripts/ci/build-distributions.mjs --base <ref> --plan    only select
//
// The hosted `plan` job runs `--plan` before the install, so this file and its
// imports use only Node modules. The web app and the backend are not here: the
// test build of `testing/e2e/scripts/build-inputs.ts` builds them. The native
// iOS and Android apps have their own release workflows.
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { buildInputHash } from "../../testing/e2e/scripts/build-inputs.ts";
import { MOBILE_APP_BUNDLE_PATHSPECS } from "../deploy/release/mobile-inputs.mjs";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));

// The packages, the build tools and the job itself.
const SHARED_INPUTS = [
  ".github/actions/distribution-builds",
  ".github/workflows/ci.yml",
  ".nvmrc",
  "config",
  "package.json",
  "patches",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "scripts/build-tools",
  "scripts/checks/run-shared-check.mjs",
  "scripts/checks/shared-check-slot.mjs",
  "scripts/checks/tsc-watch-status.mjs",
  "scripts/ci/build-distributions.mjs",
  "tsconfig.json",
];

// The extension, the Obsidian plugin and the web app import files of each
// other, and the Vite builds scan the client sources for class names. So all
// of `client` counts, except the folders that none of them reads.
const VITE_INPUTS = [
  "client",
  ":(exclude)client/touchpoints/agent-plugins",
  ":(exclude)client/touchpoints/mobile",
  ":(exclude)client/touchpoints/sdk",
  ":(exclude)client/touchpoints/self-hosting",
  "common",
  "scripts/checks/react-compiler-config.mjs",
  "scripts/dev/local-web-origin.mjs",
];

const exportMobile = (platform) => ({
  command: `pnpm exec expo export --platform ${platform} --output-dir ../../../dist/client/mobile-update/${platform}`,
  cwd: "client/touchpoints/mobile",
  // Metro's file-map and transform FileStore write non-atomically under TMPDIR.
  isolatedTmpDir: true,
  env: {
    EXPO_MOBILE_APP_PLATFORM: platform,
    EXPO_NO_DOTENV: "1",
    EXPO_NO_TELEMETRY: "1",
    EXPO_PUBLIC_USE_PRODUCTION_BACKEND: "1",
    NODE_ENV: "production",
  },
});

/** The slowest first, so that the quick ones fill the other slot. */
export const DISTRIBUTIONS = {
  extension: {
    paths: VITE_INPUTS,
    // Git ignores this file, but `check:knip` fails while it exists.
    leftover: "client/touchpoints/extension/generated-static-sync-token.ts",
    steps: [
      { command: "pnpm run build:ext" },
      { command: "node scripts/build-tools/package-extension-production.mjs" },
    ],
  },
  mobile: {
    // The JavaScript bundles of an over-the-air update, not the native apps.
    paths: [
      "client/touchpoints/mobile",
      ":(exclude)client/touchpoints/mobile/docs",
      ":(exclude)client/touchpoints/mobile/fastlane",
      ":(exclude)client/touchpoints/mobile/store-listings",
      ...MOBILE_APP_BUNDLE_PATHSPECS,
    ],
    parallelSteps: true,
    steps: [exportMobile("ios"), exportMobile("android")],
  },
  obsidian: {
    paths: VITE_INPUTS,
    steps: [{ command: "pnpm run build:obsidian:plugin:prod" }],
  },
  "provider-runtime": {
    paths: [
      "common",
      "server/launcher",
      "server/services/railway/provider-runtime",
    ],
    steps: [{ command: "pnpm run railway:build:provider-runtime" }],
  },
  sdk: {
    paths: ["client/touchpoints/sdk"],
    steps: [{ command: "pnpm run build:sdk" }],
  },
  "agent-plugins": {
    paths: [
      ".agents/plugins",
      ".claude-plugin",
      "client/touchpoints/agent-plugins",
    ],
    // `package:agent-plugins` first writes the release versions into tracked
    // files, also of the mobile app. These are its builds, on the files as
    // they are in the commit.
    steps: [
      { command: "pnpm run check:agent-plugins" },
      ...["agent", "claude", "chatgpt"].map((plugin) => ({
        command: `bash scripts/build-tools/package-${plugin}-plugin-download.sh`,
        env: { MEMEX_PLUGIN_TARGET: "production" },
      })),
      {
        command: "bash scripts/build-tools/package-agent-adapter-download.sh",
        env: {
          MEMEX_AGENT_ADAPTER_ID: "grok",
          MEMEX_PLUGIN_TARGET: "production",
        },
      },
    ],
  },
};

const NAMES = Object.keys(DISTRIBUTIONS);

/** The inputs of a distribution, in the form that Git reads. */
export const inputPaths = (name) => [
  ...SHARED_INPUTS,
  ...DISTRIBUTIONS[name].paths,
];

const hashInputs = ({ root, name, treeish }) =>
  buildInputHash({
    repoRoot: root,
    prefix: `distribution ${name}\0`,
    paths: inputPaths(name),
    treeish,
    env: {},
  });

/**
 * The distributions whose inputs in the checkout differ from the ones in
 * `base`, and one key of those inputs. The hosted job skips the builds when
 * they passed under the same key.
 */
export async function selectDistributions({ root = repoRoot, base }) {
  // A base that does not exist must fail, and not select everything or nothing.
  const commit = execFileSync(
    "git",
    ["rev-parse", "--verify", "--quiet", `${base}^{commit}`],
    { cwd: root, encoding: "utf8" },
  ).trim();
  const compared = await Promise.all(
    NAMES.map(async (name) => {
      const [before, after] = await Promise.all([
        hashInputs({ root, name, treeish: commit }),
        hashInputs({ root, name }),
      ]);
      return { name, hash: after, affected: before !== after };
    }),
  );
  const affected = compared.filter((entry) => entry.affected);
  const key = createHash("sha256");
  for (const { name, hash } of affected) key.update(`${name} ${hash}\n`);
  return {
    names: affected.map(({ name }) => name),
    key: affected.length ? `distributions-passed-${key.digest("hex")}` : "",
  };
}

async function runStep(
  { command, cwd = ".", env = {}, isolatedTmpDir = false },
  output,
) {
  const tmpDir = isolatedTmpDir
    ? mkdtempSync(path.join(os.tmpdir(), "memex-dist-"))
    : null;
  const stepEnv = tmpDir
    ? {
        ...process.env,
        ...env,
        TMPDIR: tmpDir,
        TMP: tmpDir,
        TEMP: tmpDir,
        EXPO_METRO_CACHE_OUTPUT_DIR: path.join(tmpDir, "metro-cache"),
      }
    : { ...process.env, ...env };
  try {
    return await new Promise((resolve, reject) => {
      const child = spawn("sh", ["-c", `exec ${command}`], {
        cwd: fileURLToPath(new URL(`../../${cwd}`, import.meta.url)),
        env: stepEnv,
        stdio: ["ignore", "pipe", "pipe"],
      });
      output.push(`$ ${command}\n`);
      child.stdout.on("data", (chunk) => output.push(chunk));
      child.stderr.on("data", (chunk) => output.push(chunk));
      child.once("error", reject);
      child.once("close", (code, signal) => resolve(signal ?? code));
    });
  } finally {
    if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
  }
}

export async function runDistributionSteps(
  { steps, parallelSteps = false },
  output,
) {
  if (!parallelSteps || steps.length <= 1) {
    let result = 0;
    for (const step of steps) {
      result = await runStep(step, output);
      if (result !== 0) break;
    }
    return result;
  }
  const stepOutputs = steps.map(() => []);
  const results = await Promise.all(
    steps.map((step, index) => runStep(step, stepOutputs[index])),
  );
  for (const stepOutput of stepOutputs) output.push(...stepOutput);
  return results.find((code) => code !== 0) ?? 0;
}

async function buildOne(name) {
  const { leftover } = DISTRIBUTIONS[name];
  const leftoverFile =
    leftover && fileURLToPath(new URL(`../../${leftover}`, import.meta.url));
  // A running watch build made and uses a file that was there before.
  const removesLeftover = leftoverFile && !existsSync(leftoverFile);
  const started = performance.now();
  const output = [];
  const result = await runDistributionSteps(DISTRIBUTIONS[name], output);
  if (removesLeftover) rmSync(leftoverFile, { force: true });
  const seconds = Math.round((performance.now() - started) / 1000);
  // One block for each distribution, because two builds run at a time.
  process.stdout.write(
    Buffer.concat(output.map((chunk) => Buffer.from(chunk))),
  );
  console.log(
    `[distributions] ${name}: ${result === 0 ? "built" : `FAILED (${result})`} in ${seconds} s`,
  );
  return result === 0;
}

/** Builds each named distribution, also after one failed. Returns the failed ones. */
async function buildDistributions(names, slots) {
  const queue = [...names];
  const failed = [];
  await Promise.all(
    Array.from({ length: slots }, async () => {
      for (let name = queue.shift(); name; name = queue.shift()) {
        if (!(await buildOne(name))) failed.push(name);
      }
    }),
  );
  return failed;
}

async function main() {
  const { values } = parseArgs({
    options: {
      base: { type: "string" },
      plan: { type: "boolean", default: false },
      targets: { type: "string" },
    },
  });
  if (Boolean(values.base) === Boolean(values.targets)) {
    throw new Error("Give --base <ref> or --targets <names>, and not both.");
  }
  let names = values.targets?.split(",") ?? [];
  const unknown = names.filter((name) => !NAMES.includes(name));
  if (unknown.length) {
    throw new Error(
      `Unknown distribution "${unknown.join(", ")}". Use ${NAMES.join(", ")}.`,
    );
  }
  if (values.base) {
    const selected = await selectDistributions({ base: values.base });
    names = selected.names;
    console.log(
      `[distributions] Changed after ${values.base}: ${names.join(", ") || "none"}`,
    );
    if (values.plan && process.env.GITHUB_OUTPUT) {
      appendFileSync(
        process.env.GITHUB_OUTPUT,
        `needed=${names.length > 0}\nnames=${names.join(",")}\nkey=${selected.key}\n`,
      );
    }
  }
  if (values.plan || names.length === 0) return;
  const failed = await buildDistributions(names, 2);
  if (failed.length) {
    throw new Error(`These distributions do not build: ${failed.join(", ")}`);
  }
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    console.error(`[distributions] ${error.message}`);
    process.exitCode = 1;
  }
}
