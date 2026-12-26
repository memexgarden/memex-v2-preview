// The model runs of `pnpm run review:local`. Each model runs as the job of
// the "Agent review" workflow does, with the settings of that workflow. When
// a model fails, the outputs of the other models stay for the next run.

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import {
  PROJECT_RULES_FILE,
  PROMPT_FILE,
  SCHEMA_FILE,
  root,
} from "./agent-review-constants.ts";
import { readLocalState, type LocalState } from "./agent-review-local-state.ts";
import { Refusal } from "./agent-review-maintainer.ts";
import type {
  EarlierReview,
  Range,
  ReviewEvent,
} from "./agent-review-types.ts";

const WORKFLOW_FILE = ".github/workflows/agent-review.yml";
const MODEL_VARIABLES = [
  "CLAUDE_MODEL",
  "CLAUDE_EFFORT",
  "CODEX_MODEL",
  "CODEX_EFFORT",
] as const;

const MODEL_NAMES = ["claude", "codex"] as const;
type ModelName = (typeof MODEL_NAMES)[number];
type Settings = Record<(typeof MODEL_VARIABLES)[number], string>;

export interface ModelRun {
  code: number | null;
  outputs: Record<string, string>;
  at: string;
}

/**
 * The outputs of the models that succeeded in a run in which another model
 * failed. `before` is the state that the run started from, `after` the
 * hash of the state file that it wrote, and `full` whether it read each
 * change.
 */
interface SavedOutputs {
  before: LocalState | null;
  after: string;
  full: boolean;
  models: Partial<
    Record<
      ModelName,
      { input: string; at: string; outputs: Record<string, string> }
    >
  >;
}

const sha256 = (text: string | Buffer): string =>
  createHash("sha256").update(text).digest("hex");

const stateFileHash = (file: string): string | undefined =>
  existsSync(file) ? sha256(readFileSync(file)) : undefined;

const isTextRecord = (value: unknown): value is Record<string, string> =>
  typeof value === "object" &&
  value !== null &&
  Object.values(value).every((item) => typeof item === "string");

function readSavedOutputs(file: string): SavedOutputs | undefined {
  try {
    const value = JSON.parse(readFileSync(file, "utf8")) as SavedOutputs;
    const { before, after, full, models } = value;
    const valid =
      typeof after === "string" &&
      typeof full === "boolean" &&
      (before === null ||
        (Array.isArray(before?.issues) && Array.isArray(before.reviews))) &&
      typeof models === "object" &&
      models !== null &&
      Object.values(models).every(
        (model) =>
          typeof model?.input === "string" &&
          typeof model.at === "string" &&
          isTextRecord(model.outputs),
      );
    return valid ? value : undefined;
  } catch {
    return undefined;
  }
}

export const savedOutputsFile = (stateFile: string): string =>
  path.join(path.dirname(stateFile), "model-outputs", path.basename(stateFile));

/**
 * The state that the run starts from. While the state file is the one that
 * a run with a failed model wrote, this is the state before that run, so
 * that the models get the same input again and a saved output can count.
 * A run with another `full` value cannot reuse an output. It starts from
 * the state that the failed run wrote, because the state before a `--full`
 * run does not have the findings that only a read of each change gives.
 */
export function startState({
  stateFile,
  outputsFile,
  full,
}: {
  stateFile: string;
  outputsFile: string;
  full: boolean;
}): { saved: LocalState | undefined; outputs: SavedOutputs | undefined } {
  const outputs = readSavedOutputs(outputsFile);
  if (
    outputs &&
    outputs.full === full &&
    outputs.after === stateFileHash(stateFile)
  ) {
    return { saved: outputs.before ?? undefined, outputs };
  }
  return { saved: readLocalState(stateFile), outputs: undefined };
}

/**
 * A hash of each input that can change the answer of a model. The models
 * read the event, the earlier review and the rule files, and the scope
 * comes from the range and --full.
 */
export function reviewInputs({
  settings,
  event,
  range,
  earlier,
  full,
}: {
  settings: Settings;
  event: ReviewEvent;
  range: Range;
  earlier: EarlierReview | undefined;
  full: boolean;
}): Record<ModelName, string> {
  const files = [PROMPT_FILE, PROJECT_RULES_FILE, SCHEMA_FILE].map((file) => {
    const absolute = path.join(root, file);
    return [file, existsSync(absolute) ? sha256(readFileSync(absolute)) : null];
  });
  const input = (model: string, effort: string): string =>
    sha256(
      JSON.stringify({
        model,
        effort,
        event,
        range,
        earlier: earlier ?? null,
        full,
        files,
      }),
    );
  return {
    claude: input(settings.CLAUDE_MODEL, settings.CLAUDE_EFFORT),
    codex: input(settings.CODEX_MODEL, settings.CODEX_EFFORT),
  };
}

const succeeded = (run: ModelRun): boolean =>
  run.code === 0 && run.outputs.status === "ok";

/** Runs each model whose saved output is not for the same input. */
export async function runModels({
  directory,
  environment,
  inputs,
  saved,
}: {
  directory: string;
  environment: NodeJS.ProcessEnv;
  inputs: Record<ModelName, string>;
  saved: SavedOutputs | undefined;
}): Promise<Record<ModelName, ModelRun>> {
  const [claude, codex] = await Promise.all(
    MODEL_NAMES.map(async (name): Promise<ModelRun> => {
      const kept = saved?.models[name];
      if (kept?.input === inputs[name]) {
        console.log(
          `${name === "claude" ? "Claude" : "Codex"}: reused the result for the same review input (from ${kept.at}).`,
        );
        return { code: 0, outputs: kept.outputs, at: kept.at };
      }
      const run = await runModel({ name, directory, environment });
      return { ...run, at: new Date().toISOString() };
    }),
  );
  return { claude: claude!, codex: codex! };
}

/**
 * Saves the outputs of the models that succeeded when another model failed,
 * so that the next run with the same input runs only the failed models.
 * Call it after the state file is written.
 */
export function keepOutputs({
  outputsFile,
  stateFile,
  before,
  full,
  inputs,
  runs,
}: {
  outputsFile: string;
  stateFile: string;
  before: LocalState | undefined;
  full: boolean;
  inputs: Record<ModelName, string>;
  runs: Record<ModelName, ModelRun>;
}): void {
  const ok = MODEL_NAMES.filter((name) => succeeded(runs[name]));
  const after = stateFileHash(stateFile);
  if (ok.length === 0 || ok.length === MODEL_NAMES.length || !after) {
    rmSync(outputsFile, { force: true });
    return;
  }
  const saved: SavedOutputs = {
    before: before ?? null,
    after,
    full,
    models: Object.fromEntries(
      ok.map((name) => [
        name,
        { input: inputs[name], at: runs[name].at, outputs: runs[name].outputs },
      ]),
    ),
  };
  mkdirSync(path.dirname(outputsFile), { recursive: true });
  writeFileSync(outputsFile, JSON.stringify(saved));
}

/** Reads the `env:` block of the workflow, so that CI and this run agree. */
export function workflowSettings(): Settings {
  const lines = readFileSync(path.join(root, WORKFLOW_FILE), "utf8").split(
    "\n",
  );
  const start = lines.indexOf("env:");
  const values = new Map<string, string>();
  for (const line of start === -1 ? [] : lines.slice(start + 1)) {
    if (line.trim() !== "" && !line.startsWith(" ")) {
      break;
    }
    const match = line.match(/^ +([A-Z_]+): *(.+?) *$/);
    if (match?.[1] && match[2]) {
      values.set(match[1], match[2].replace(/^(["'])(.*)\1$/, "$2"));
    }
  }
  const settings = {} as Settings;
  for (const name of MODEL_VARIABLES) {
    const value = values.get(name);
    if (!value) {
      throw new Refusal(`The env block of ${WORKFLOW_FILE} has no ${name}.`);
    }
    settings[name] = value;
  }
  return settings;
}

function runModel({
  name,
  directory,
  environment,
}: {
  name: "claude" | "codex";
  directory: string;
  environment: NodeJS.ProcessEnv;
}): Promise<Omit<ModelRun, "at">> {
  const outputFile = path.join(directory, `${name}-output.txt`);
  writeFileSync(outputFile, "");
  const child = spawn(process.execPath, ["scripts/agent-review.ts", name], {
    cwd: root,
    env: { ...environment, GITHUB_OUTPUT: outputFile },
  });
  const print = (stream: NodeJS.ReadableStream) => {
    let rest = "";
    stream.on("data", (chunk: Buffer) => {
      const lines = (rest + chunk.toString()).split("\n");
      rest = lines.pop() ?? "";
      for (const line of lines) {
        console.log(`[${name}] ${line}`);
      }
    });
    stream.on("end", () => rest && console.log(`[${name}] ${rest}`));
  };
  print(child.stdout);
  print(child.stderr);
  return new Promise((resolve) => {
    child.on("close", (code) => {
      const outputs: Record<string, string> = {};
      for (const line of readFileSync(outputFile, "utf8").split("\n")) {
        const at = line.indexOf("=");
        if (at > 0) {
          outputs[line.slice(0, at)] = line.slice(at + 1);
        }
      }
      resolve({ code, outputs });
    });
  });
}
