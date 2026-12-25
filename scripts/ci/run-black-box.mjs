/* oxlint-disable no-console */
// Runs one group of the scheduled black box suite on a test backend of its own:
//
//   node scripts/ci/run-black-box.mjs <group>
//
// black-box-groups.mjs lists the groups. The keys come from the environment:
// STRIPE_SECRET_KEY (test mode) and OPENROUTER_API_KEY. Without them the group
// still runs, and the scenarios that need a key fail. The reports and the use
// of the computer go to testing/e2e/.artifacts/groups/<group>/.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statfsSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { installServiceDependencies } from "../../testing/e2e/scripts/service-dependencies.mjs";
import { prepareUploadFiles } from "../../testing/e2e/scripts/upload-files.mjs";
import { backendFiles, blackBoxGroups, webGroup } from "./black-box-groups.mjs";
import { namespaceTool, repoRoot, run, withStack } from "./stack.mjs";

const group = process.argv[2];
if (!blackBoxGroups.includes(group)) {
  throw new Error(`Give a group: ${blackBoxGroups.join(", ")}.`);
}

const ADMIN = "e2e-admin@example.com";

/** Takes the keys out of the environment, so that no build can read them. */
function takeKeys() {
  const stripe = process.env.STRIPE_SECRET_KEY?.trim();
  const openrouter = process.env.OPENROUTER_API_KEY?.trim();
  delete process.env.STRIPE_SECRET_KEY;
  delete process.env.OPENROUTER_API_KEY;
  if (stripe && !/^(sk|rk)_test_/.test(stripe)) {
    throw new Error("STRIPE_SECRET_KEY is not a test mode key.");
  }
  return { stripe, openrouter };
}

/** The secret that the Stripe tool signs forwarded events with. */
function stripeWebhookSecret(stripe) {
  // Only the backend tests use the tool. Others sign their own calls.
  if (!stripe || group !== "backend") {
    return `whsec_${randomBytes(24).toString("hex")}`;
  }
  const secret = execFileSync("stripe", ["listen", "--print-secret"], {
    encoding: "utf8",
    env: { ...process.env, STRIPE_API_KEY: stripe },
  }).trim();
  // Hides it in the log of the run.
  if (process.env.GITHUB_ACTIONS) console.log(`::add-mask::${secret}`);
  return secret;
}

function providerKeys({ stripe, openrouter }) {
  return [
    `E2E_ADMIN_EMAIL=${ADMIN}`,
    `MEMEX_ADMIN_EMAILS=${ADMIN}`,
    `STRIPE_WEBHOOK_SECRET=${stripeWebhookSecret(stripe)}`,
    ...(stripe ? [`STRIPE_SECRET_KEY=${stripe}`] : []),
    ...(openrouter
      ? [
          `OPENROUTER_API_KEY=${openrouter}`,
          `E2E_OPENROUTER_API_KEY=${openrouter}`,
        ]
      : []),
    "",
  ].join("\n");
}

function watchComputer() {
  const started = Date.now();
  const disk = () => {
    const { blocks, bfree, bsize } = statfsSync(repoRoot);
    return (blocks - bfree) * bsize;
  };
  const diskAtStart = disk();
  let peakMemory = 0;
  let peakDisk = 0;
  const sample = () => {
    peakMemory = Math.max(peakMemory, os.totalmem() - os.freemem());
    peakDisk = Math.max(peakDisk, disk());
  };
  sample();
  const timer = setInterval(sample, 5_000);
  return () => {
    clearInterval(timer);
    sample();
    const gb = (bytes) => Math.round(bytes / 1e7) / 100;
    return {
      runner: `${os.platform()} ${os.arch()}, ${os.availableParallelism()} cores, ${gb(os.totalmem())} GB`,
      seconds: Math.round((Date.now() - started) / 1000),
      peakMemoryGb: gb(peakMemory),
      peakDiskGb: gb(peakDisk),
      addedDiskGb: gb(peakDisk - diskAtStart),
    };
  };
}

const outDir = `testing/e2e/.artifacts/groups/${group}`;

function runGroup({ namespace, portOffset }) {
  if (group === "extension") {
    // Three browsers and a backend share four cores, so the default limit of
    // five seconds is too short for a page to show.
    const limit = ["--assertion-timeout", "20000"];
    return run("pnpm", ["run", "test:e2e:extension", ...limit], {
      env: {
        // x.com refuses a headless browser by its name.
        E2E_EXTENSION_USER_AGENT:
          "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36",
        E2E_EXTENSION_NAMESPACE: namespace,
        E2E_EXTENSION_PORT_OFFSET: portOffset,
        E2E_EXTENSION_KEEP_BACKEND: "1",
        E2E_EXTENSION_SHARDS: "2",
        E2E_OUTPUT: path.join(repoRoot, outDir, "extension"),
      },
    });
  }
  if (group === "backend") {
    return run(
      "pnpm",
      [
        "--filter",
        "server",
        "exec",
        "vitest",
        "run",
        "--reporter=default",
        "--reporter=json",
        `--outputFile=${path.join(repoRoot, outDir, "vitest.json")}`,
        ...backendFiles.map((file) => path.relative("server", file)),
      ],
      { env: { MEMEX_TEST_NAMESPACE: namespace } },
    );
  }
  const { workers, folders } = webGroup(group);
  return namespaceTool(
    "run",
    namespace,
    "--workers",
    String(workers),
    "--output",
    `${outDir}/web`,
    ...folders.split(" ").map((name) => `testing/e2e/scenarios/${name}/`),
  );
}

const TEXT_REPORT = /\.(json|xml|md|txt|log|html)$/;

/**
 * Takes the keys out of the text reports and deletes any other file with a
 * key, because the reports leave the runner. A test types a key into the app,
 * so the report of a passed group can have one.
 */
function removeKeysFromReports(keys) {
  const values = Object.values(keys).filter(Boolean);
  let deleted = 0;
  for (const entry of readdirSync(path.join(repoRoot, outDir), {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    const bytes = readFileSync(file);
    if (!values.some((value) => bytes.includes(value))) continue;
    if (TEXT_REPORT.test(entry.name)) {
      let text = bytes.toString("utf8");
      for (const value of values) text = text.replaceAll(value, "[key]");
      writeFileSync(file, text);
      continue;
    }
    rmSync(file);
    deleted += 1;
    console.error(`Deleted ${path.relative(repoRoot, file)}: it had a key.`);
  }
  return deleted;
}

const keys = takeKeys();
if (group === "harness") {
  // The page for data from the first Memex shows its form only in a build with
  // these values. The test does not sign in there.
  process.env.VITE_V1_FIREBASE_API_KEY = "not-a-key";
  process.env.VITE_V1_FIREBASE_AUTH_DOMAIN = "example.com";
  process.env.VITE_V1_FIREBASE_PROJECT_ID = "worldbrain-1057";
}
rmSync(path.join(repoRoot, outDir), { recursive: true, force: true });
mkdirSync(path.join(repoRoot, outDir), { recursive: true });
const computer = watchComputer();
let passed = false;
try {
  await installServiceDependencies();
  await prepareUploadFiles();
  await withStack(runGroup, { providerKeys: providerKeys(keys) });
  passed = true;
} finally {
  if (removeKeysFromReports(keys) > 0) {
    passed = false;
    process.exitCode = 1;
  }
  writeFileSync(
    path.join(repoRoot, outDir, "computer.json"),
    `${JSON.stringify({ passed, ...computer() }, null, 2)}\n`,
  );
}
