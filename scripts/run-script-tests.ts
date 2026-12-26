// Runs `scripts/*.test.ts` heaviest-first and supports deterministic
// weight-balanced sharding (`--shard=<index>/<count>`) for CI.
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveLocalWorkers, withDevSlot } from "./dev-slot.ts";

const TEST_CASE_PATTERN = /\b(?:it|test)\s*\(/g;
const SHARD_PATTERN = /^(\d+)\/(\d+)$/;

export interface ShardSpec {
  index: number;
  count: number;
}

export function parseShard(raw: string): ShardSpec {
  const match = SHARD_PATTERN.exec(raw.trim());
  if (!match) {
    throw new Error(`--shard must be <index>/<count>, got "${raw}".`);
  }
  const index = Number(match[1]);
  const count = Number(match[2]);
  if (!Number.isInteger(index) || !Number.isInteger(count) || count < 1) {
    throw new Error(`--shard count must be at least 1, got "${raw}".`);
  }
  if (index < 1 || index > count) {
    throw new Error(
      `--shard index must be between 1 and ${count}, got "${raw}".`,
    );
  }
  return { index, count };
}

export function estimateScriptTestWeight(filePath: string): number {
  const source = readFileSync(filePath, "utf8");
  const tests = Math.max(1, source.match(TEST_CASE_PATTERN)?.length ?? 0);
  return tests * 2 + Math.ceil(Buffer.byteLength(source, "utf8") / 2000);
}

export function selectScriptTests({
  root,
  files,
  shard,
}: {
  root: string;
  files?: readonly string[];
  shard?: ShardSpec;
}): string[] {
  const discovered =
    files ??
    readdirSync(path.join(root, "scripts"))
      .filter((entry) => entry.endsWith(".test.ts"))
      .toSorted()
      .map((entry) => `scripts/${entry}`);

  const ranked = discovered
    .map((file) => ({
      file,
      weight: estimateScriptTestWeight(path.join(root, file)),
    }))
    // The path breaks a tie so every CI shard makes the exact same split.
    .toSorted((a, b) => b.weight - a.weight || (a.file < b.file ? -1 : 1));

  if (!shard) {
    return ranked.map((item) => item.file);
  }
  const bins = Array.from({ length: shard.count }, () => ({
    weight: 0,
    files: [] as string[],
  }));
  for (const { file, weight } of ranked) {
    const smallest = bins.reduce((least, current) =>
      current.weight < least.weight ? current : least,
    );
    smallest.weight += weight;
    smallest.files.push(file);
  }
  return bins[shard.index - 1]!.files;
}

function parseCli(argv: readonly string[]): {
  shard: ShardSpec | undefined;
  extraArgs: string[];
  explicitFiles: string[];
} {
  let shard: ShardSpec | undefined;
  const extraArgs: string[] = [];
  const explicitFiles: string[] = [];
  const args = argv[0] === "--" ? argv.slice(1) : argv;

  for (let index = 0; index < args.length; index++) {
    const arg = args[index]!;
    if (arg === "--shard") {
      const next = args[index + 1];
      if (!next) {
        throw new Error("--shard requires a <index>/<count> value.");
      }
      shard = parseShard(next);
      index++;
      continue;
    }
    if (arg.startsWith("--shard=")) {
      shard = parseShard(arg.slice("--shard=".length));
      continue;
    }
    if (arg.startsWith("-")) {
      extraArgs.push(arg);
      continue;
    }
    explicitFiles.push(arg);
  }
  return { shard, extraArgs, explicitFiles };
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  const root = fileURLToPath(new URL("..", import.meta.url));
  let parsed: ReturnType<typeof parseCli>;
  try {
    parsed = parseCli(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  const selected = selectScriptTests({
    root,
    ...(parsed.explicitFiles.length > 0 ? { files: parsed.explicitFiles } : {}),
    ...(parsed.shard ? { shard: parsed.shard } : {}),
  });
  if (selected.length === 0) {
    process.exit(0);
  }
  const hasExplicitConcurrency = parsed.extraArgs.some(
    (arg) =>
      arg === "--test-concurrency" || arg.startsWith("--test-concurrency="),
  );
  const localWorkers = resolveLocalWorkers();
  const concurrencyArgs =
    !hasExplicitConcurrency && localWorkers !== undefined
      ? [`--test-concurrency=${localWorkers}`]
      : [];
  const exitCode = await withDevSlot(
    "heavy",
    () => {
      const result = spawnSync(
        process.execPath,
        ["--test", ...concurrencyArgs, ...parsed.extraArgs, ...selected],
        { cwd: root, stdio: "inherit" },
      );
      if (result.error) {
        console.error(result.error.message);
        return 1;
      }
      return result.status ?? 1;
    },
    { command: "run-script-tests", cwd: root },
  );
  process.exit(exitCode);
}
