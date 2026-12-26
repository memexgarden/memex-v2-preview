/* oxlint-disable no-console */
import { appendFile, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { RELEASE_TARGET_IDS, WORKFLOW_TARGETS } from "./targets.mjs";

const NATIVE_TO_OTA_PAIR = [
  ["mobile-native-ios", "mobile-ota-ios"],
  ["mobile-native-android", "mobile-ota-android"],
];

/**
 * A rehearsal schedules every target, each on its own, so every release job
 * runs up to its publish step.
 *
 * @returns {{
 *   workflows: Record<string, Record<string, string>>,
 *   scheduled: Record<string, string>,
 *   dropped: { target: string, reason: string }[],
 * }}
 */
export function planRelease({ currentHashes, ledger = {}, rehearsal = false }) {
  if (!currentHashes || typeof currentHashes !== "object") {
    throw new Error("currentHashes must be an object mapping targetId to hash");
  }
  const scheduled = {};
  const dropped = [];

  for (const targetId of RELEASE_TARGET_IDS) {
    const nextHash = currentHashes[targetId];
    if (typeof nextHash !== "string" || nextHash.length === 0) {
      throw new Error(
        `Missing computed hash for release target "${targetId}"`,
      );
    }
    const liveHash = ledger?.[targetId]?.hash ?? null;
    if (rehearsal || liveHash !== nextHash) {
      scheduled[targetId] = nextHash;
    }
  }

  // A store build carries the bundle, so the native job also records the
  // update target. Otherwise the next release run would publish the same bundle.
  const bundledUpdates = {};
  for (const [nativeTarget, otaTarget] of NATIVE_TO_OTA_PAIR) {
    if (rehearsal || !(nativeTarget in scheduled)) continue;
    if (otaTarget in scheduled) {
      delete scheduled[otaTarget];
      dropped.push({
        target: otaTarget,
        reason: `superseded by ${nativeTarget}`,
      });
    }
    bundledUpdates[otaTarget] = currentHashes[otaTarget];
  }

  const workflows = {};
  for (const [workflowKey, targetIds] of Object.entries(WORKFLOW_TARGETS)) {
    const targetMap = {};
    for (const targetId of targetIds) {
      if (targetId in scheduled) {
        targetMap[targetId] = scheduled[targetId];
      }
    }
    workflows[workflowKey] = targetMap;
  }
  Object.assign(workflows.mobileNative, bundledUpdates);

  return {
    workflows,
    scheduled,
    dropped,
  };
}

export function formatGithubOutputs({ plan, currentHashes }) {
  const workflowOutputNames = [
    ["backend", "backend"],
    ["mobileOta", "mobile_ota"],
    ["mobileNative", "mobile_native"],
    ["extension", "extension"],
    ["obsidian", "obsidian"],
    ["sdk", "sdk"],
    ["agentPlugins", "agent_plugins"],
  ];

  const lines = [`hashes=${JSON.stringify(currentHashes)}`];
  lines.push(
    `backend_target_ids=${Object.keys(plan.workflows.backend).join(",")}`,
  );

  for (const [workflowKey, outputPrefix] of workflowOutputNames) {
    const targetMap = plan.workflows[workflowKey];
    const hasTargets = Object.keys(targetMap).length > 0;
    lines.push(`${outputPrefix}_targets=${JSON.stringify(targetMap)}`);
    lines.push(`${outputPrefix}_has_targets=${hasTargets ? "true" : "false"}`);
  }

  return lines;
}

function parseCliArgs(argv) {
  const parsed = {
    hashesFile: null,
    hashesJson: null,
    ledgerFile: null,
    ledgerJson: null,
    githubOutput: null,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--hashes-file") {
      parsed.hashesFile = argv[++index] ?? null;
    } else if (arg === "--hashes") {
      parsed.hashesJson = argv[++index] ?? null;
    } else if (arg === "--ledger-file") {
      parsed.ledgerFile = argv[++index] ?? null;
    } else if (arg === "--ledger") {
      parsed.ledgerJson = argv[++index] ?? null;
    } else if (arg === "--rehearsal") {
      parsed.rehearsal = true;
    } else if (arg === "--github-output") {
      parsed.githubOutput = argv[++index] ?? null;
    } else if (arg === "--help" || arg === "-h") {
      console.error(
        "Usage: node scripts/deploy/release/plan.mjs --hashes-file <path> --ledger-file <path> [--rehearsal] [--github-output <path>]",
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
  const hashesRaw = args.hashesFile
    ? await readFile(args.hashesFile, "utf8")
    : args.hashesJson;
  const ledgerRaw = args.ledgerFile
    ? await readFile(args.ledgerFile, "utf8")
    : args.ledgerJson ?? "{}";

  if (!hashesRaw) {
    throw new Error("Provide --hashes-file <path> or --hashes <json>");
  }

  const currentHashes = JSON.parse(hashesRaw);
  const ledger = JSON.parse(ledgerRaw);
  const plan = planRelease({
    currentHashes,
    ledger,
    rehearsal: args.rehearsal === true,
  });

  if (args.githubOutput) {
    const lines = formatGithubOutputs({ plan, currentHashes });
    await appendFile(args.githubOutput, `${lines.join("\n")}\n`);
  }

  console.log(JSON.stringify(plan, null, 2));
}
