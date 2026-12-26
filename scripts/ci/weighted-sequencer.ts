import { readFileSync } from "node:fs";
import path from "node:path";
import { BaseSequencer, type TestSpecification } from "vitest/node";

const repoRoot = path.resolve(import.meta.dirname, "../..");

/**
 * Seconds of the slow test files in CI. `record-test-weights.mjs` writes them.
 * A file without an entry is short or new.
 */
const weights: Record<string, number> = JSON.parse(
  readFileSync(path.join(import.meta.dirname, "test-weights.json"), "utf8"),
);

// The usual test time of a file without an entry, and the time to load a file.
const SHORT_FILE_SECONDS = 1.5;
const LOAD_SECONDS = 2;

export function weightOf(file: string) {
  return (weights[file] ?? SHORT_FILE_SECONDS) + LOAD_SECONDS;
}

/** Slow files first. The path decides between equals, so each job agrees. */
function compareByWeight(left: string, right: string) {
  return (
    weightOf(right) - weightOf(left) ||
    (left < right ? -1 : left > right ? 1 : 0)
  );
}

/**
 * Splits the files so that each shard has about the same work. It gives each
 * file, from slow to short, to the shard with the least work so far.
 */
export function splitByWeight(files: string[], count: number) {
  const shards = Array.from({ length: count }, () => ({
    seconds: 0,
    files: [] as string[],
  }));
  for (const file of [...files].sort(compareByWeight)) {
    const lightest = shards.reduce((best, shard) =>
      shard.seconds < best.seconds ? shard : best,
    );
    lightest.files.push(file);
    lightest.seconds += weightOf(file);
  }
  return shards;
}

const fileOf = (spec: TestSpecification) =>
  path.relative(repoRoot, spec.moduleId).split(path.sep).join("/");

/**
 * Vitest splits files by a hash of their path, so one shard can get most of the
 * slow ones, and it starts them in the order of their size. This splits and
 * starts them by their time.
 */
export class WeightedSequencer extends BaseSequencer {
  override async shard(specs: TestSpecification[]) {
    const { index, count } = this.ctx.config.shard!;
    const files = new Set(
      splitByWeight([...new Set(specs.map(fileOf))], count)[index - 1]!.files,
    );
    return specs.filter((spec) => files.has(fileOf(spec)));
  }

  override async sort(specs: TestSpecification[]) {
    const ordered = await super.sort(specs);
    // A local run keeps the order of Vitest, which starts failed files first.
    if (!this.ctx.config.shard) return ordered;
    return ordered.sort((left, right) =>
      left.project === right.project
        ? compareByWeight(fileOf(left), fileOf(right))
        : 0,
    );
  }
}
