// The fixture of the lint rule tests: each test file imports it.
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";

export const lintDirectory = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(lintDirectory, "..");
const oxlint = path.join(repoRoot, "node_modules/.bin/oxlint");

let isolatedPlugins: Promise<string> | undefined;

// Plugins read `../lint.project.json` relative to their own directory. Copying
// `lint/` into a temp directory with no project file keeps template rule tests
// from reading a downstream project's `lint.project.json`.
function defaultPlugins(): Promise<string> {
  if (!isolatedPlugins) {
    isolatedPlugins = (async () => {
      const directory = await mkdtemp(path.join(os.tmpdir(), "lint-default-"));
      process.once("exit", () => {
        rmSync(directory, { recursive: true, force: true });
      });
      const copy = path.join(directory, "lint");
      await cp(lintDirectory, copy, { recursive: true });
      return copy;
    })();
  }
  return isolatedPlugins;
}

interface OxlintConfig {
  rules: Record<string, unknown>;
  overrides?: {
    files: string[];
    excludeFiles?: string[];
    rules?: Record<string, unknown>;
  }[];
}

interface OxlintOutput {
  diagnostics: { code: string; filename: string }[];
}

const select = (rules: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(rules).filter(([name]) =>
      /^(?:architecture|stack|testing)\//.test(name),
    ),
  );

const anywhere = (patterns: string[]) =>
  patterns.map((pattern) => `**/${pattern}`);

const isOff = (setting: unknown) => {
  const severity: unknown = Array.isArray(setting) ? setting[0] : setting;
  return severity === "off" || severity === 0;
};

/**
 * The rule options of the repository, so the tests cover the real
 * configuration. The options of a test replace them, also in each override
 * that turns the rule on. An override that turns it off stays.
 */
async function projectRules(
  configFile: string,
  testRules: Record<string, unknown>,
) {
  const config = JSON.parse(await readFile(configFile, "utf8")) as OxlintConfig;
  return {
    rules: { ...select(config.rules), ...testRules },
    overrides: (config.overrides ?? [])
      .map(({ files, excludeFiles, rules = {} }) => ({
        files: anywhere(files),
        ...(excludeFiles ? { excludeFiles: anywhere(excludeFiles) } : {}),
        rules: Object.fromEntries(
          Object.entries(select(rules)).map(([name, setting]) => [
            name,
            name in testRules && !isOff(setting) ? testRules[name] : setting,
          ]),
        ),
      }))
      .filter((override) => Object.keys(override.rules).length),
  };
}

/**
 * Lint fixture files with the project's architecture, stack, and testing rules.
 * Returns "<file>: <rule>" for every problem found.
 */
export async function lint(
  context: TestContext,
  files: Record<string, string>,
  {
    plugins,
    rules = {},
    configFile = path.join(repoRoot, ".oxlintrc.json"),
  }: {
    plugins?: string;
    rules?: Record<string, unknown>;
    configFile?: string;
  } = {},
): Promise<string[]> {
  const pluginDirectory = plugins ?? (await defaultPlugins());
  const directory = await mkdtemp(path.join(os.tmpdir(), "lint-rules-"));
  context.after(() => rm(directory, { recursive: true, force: true }));

  for (const [file, content] of Object.entries(files)) {
    const target = path.join(directory, file);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content);
  }
  const configPath = path.join(directory, "oxlintrc.json");
  const project = await projectRules(configFile, rules);
  await writeFile(
    configPath,
    JSON.stringify({
      plugins: ["typescript"],
      categories: {},
      jsPlugins: [
        path.join(pluginDirectory, "architecture-plugin.ts"),
        path.join(pluginDirectory, "stack-plugin.ts"),
        path.join(pluginDirectory, "testing-plugin.ts"),
      ],
      ...project,
    }),
  );

  let output: string;
  try {
    output = execFileSync(oxlint, ["-c", configPath, "-f", "json", "."], {
      cwd: directory,
      encoding: "utf8",
    });
  } catch (error) {
    output = (error as { stdout: string }).stdout;
  }
  return (JSON.parse(output) as OxlintOutput).diagnostics
    .filter((problem) => /^(?:architecture|stack|testing)\(/.test(problem.code))
    .map(
      (problem) =>
        `${path.relative(directory, path.resolve(directory, problem.filename))}: ${problem.code}`,
    )
    .toSorted();
}
