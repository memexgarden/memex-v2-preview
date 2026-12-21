/* oxlint-disable no-console */
import { appendFile, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertKnownTargetId,
  RELEASE_TARGET_IDS,
  WORKFLOW_TARGETS,
} from "./targets.mjs";

const NATIVE_TO_OTA_PAIR = [
  ["mobile-native-ios", "mobile-ota-ios"],
  ["mobile-native-android", "mobile-ota-android"],
];

export function parseReleaseTargets(releaseTargets) {
  if (releaseTargets == null) {
    return new Set();
  }
  const items =
    typeof releaseTargets === "string"
      ? releaseTargets.split(",")
      : [...releaseTargets];
  const parsed = new Set();
  for (const raw of items) {
    const id = String(raw).trim();
    if (!id) continue;
    assertKnownTargetId(id);
    parsed.add(id);
  }
  return parsed;
}

export function planRelease({ currentHashes, ledger = {}, releaseTargets }) {
  if (!currentHashes || typeof currentHashes !== "object") {
    throw new Error("currentHashes must be an object mapping targetId to hash");
  }
  const enabledTargets = parseReleaseTargets(releaseTargets);
  const scheduled = {};
  const dropped = [];

  for (const targetId of RELEASE_TARGET_IDS) {
    if (!enabledTargets.has(targetId)) {
      continue;
    }
    const nextHash = currentHashes[targetId];
    if (typeof nextHash !== "string" || nextHash.length === 0) {
      throw new Error(
        `Missing computed hash for enabled release target "${targetId}"`,
      );
    }
    const liveHash = ledger?.[targetId]?.hash ?? null;
    if (liveHash !== nextHash) {
      scheduled[targetId] = nextHash;
    }
  }

  // A store build carries the bundle, so the native job also records the
  // update target; otherwise the next merge would publish the same bundle.
  const bundledUpdates = {};
  for (const [nativeTarget, otaTarget] of NATIVE_TO_OTA_PAIR) {
    if (!(nativeTarget in scheduled)) continue;
    if (otaTarget in scheduled) {
      delete scheduled[otaTarget];
      dropped.push({
        target: otaTarget,
        reason: `superseded by ${nativeTarget}`,
      });
    }
    if (enabledTargets.has(otaTarget)) {
      bundledUpdates[otaTarget] = currentHashes[otaTarget];
    }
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
  lines.push(`backend_hash=${plan.workflows.backend.backend ?? ""}`);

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
    releaseTargets: process.env.RELEASE_TARGETS ?? "",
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
    } else if (arg === "--release-targets") {
      parsed.releaseTargets = argv[++index] ?? "";
    } else if (arg === "--github-output") {
      parsed.githubOutput = argv[++index] ?? null;
    } else if (arg === "--help" || arg === "-h") {
      console.error(
        "Usage: node scripts/deploy/release/plan.mjs --hashes-file <path> --ledger-file <path> [--release-targets <csv>] [--github-output <path>]",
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
    releaseTargets: args.releaseTargets,
  });

  if (args.githubOutput) {
    const lines = formatGithubOutputs({ plan, currentHashes });
    await appendFile(args.githubOutput, `${lines.join("\n")}\n`);
  }

  console.log(JSON.stringify(plan, null, 2));
}
