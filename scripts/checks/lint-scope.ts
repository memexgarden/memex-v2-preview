// Finds the files that the lint rules of this project can judge differently
// after a change: the changed files and the files that depend on them.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { resolveImport } from "../../lint/paths.ts";

export const LINT_ROOTS = [
  "client",
  "server",
  "common",
  "scripts",
  "testing",
  "lint",
  ".agents/hooks",
];

// More files than this take about as long as all of them.
const MAX_FILES = 1500;

const SOURCE = /\.[cm]?[jt]sx?$/;

// A rule reads these for any file, so a change can affect every file.
const SHARED_INPUTS = [
  /^lint\//,
  /^(\.oxlintrc\.json|lint\.project\.json|\.eslintignore|pnpm-lock\.yaml)$/,
  /^scripts\/checks\/(oxlint-|lint|raw-dialog-exceptions)/,
  /(^|\/)(package|components|tsconfig[^/]*)\.json$/,
  // The theme names the spacing that the class names may use.
  /\/core\/ui\/[^/]+\.css$/,
];

const IMPORT =
  /(import|export)\b[^;'"`]*?\bfrom\s*["']([^"'\n]+)["']|\bimport\s*\(?\s*["']([^"'\n]+)["']/g;
// `class A extends B`, `export { B }` and `export default B` can hand on a class
// that the file imports.
const HANDS_ON =
  /\bclass\s+[\w$]+[^{]*\bextends\s|\bexport\s*\{|\bexport\s+default\s+[\w$]+\s*;/;

interface Importer {
  file: string;
  /** Its own importers can see the change too, through a re-export or a subclass. */
  passesOn: boolean;
}

// `./note`, `./note.js` and `./note/index.ts` name the same file.
const moduleKey = (file: string) =>
  file.replace(/(\.d)?\.[cm]?[jt]sx?$/, "").replace(/\/index$/, "");

function readImporters(root: string, files: readonly string[]) {
  const importers = new Map<string, Importer[]>();
  for (const file of files) {
    const absolute = path.join(root, file);
    const text = readFileSync(absolute, "utf8");
    const handsOn = HANDS_ON.test(text);
    for (const [, keyword, from, bare] of text.matchAll(IMPORT)) {
      const target = resolveImport(absolute, from ?? bare);
      if (!target) {
        continue;
      }
      const key = moduleKey(target);
      const known = importers.get(key) ?? [];
      known.push({ file, passesOn: handsOn || keyword === "export" });
      importers.set(key, known);
    }
  }
  return importers;
}

export type LintScope = { files: string[] } | { all: string };

/**
 * `changed` has the changed, new and deleted files, and `sources` the files of
 * the checkout. Both are relative to `root`.
 */
export function lintScope({
  root,
  changed,
  sources,
}: {
  root: string;
  changed: readonly string[];
  sources: readonly string[];
}): LintScope {
  const shared = changed.find((file) =>
    SHARED_INPUTS.some((pattern) => pattern.test(file)),
  );
  if (shared) {
    return { all: `${shared} changed` };
  }
  const isLinted = (file: string) =>
    SOURCE.test(file) &&
    LINT_ROOTS.some((folder) => file.startsWith(`${folder}/`));
  const present = sources.filter(
    (file) => isLinted(file) && existsSync(path.join(root, file)),
  );
  const pending = changed.filter(isLinted);
  if (pending.length === 0) {
    return { files: [] };
  }
  const importers = readImporters(root, present);
  const selected = new Set(pending);
  const followed = new Set(pending);
  for (const file of followed) {
    const key = moduleKey(path.join(root, file));
    for (const importer of importers.get(key) ?? []) {
      selected.add(importer.file);
      if (importer.passesOn) {
        followed.add(importer.file);
      }
    }
  }
  const existing = new Set(present);
  const files = [...selected].filter((file) => existing.has(file)).toSorted();
  return files.length > MAX_FILES
    ? { all: `${files.length} files depend on the change` }
    : { files };
}

interface LintConfig {
  plugins?: string[];
  jsPlugins?: unknown;
  rules?: Record<string, unknown>;
  overrides?: LintConfig[];
}

/** The config with only the rules that oxlint has itself, which run in about a second. */
export function builtInConfig(config: LintConfig): LintConfig {
  const plugins = new Set(
    [config, ...(config.overrides ?? [])].flatMap((part) => part.plugins ?? []),
  );
  const strip = ({
    jsPlugins: _,
    rules,
    overrides,
    ...rest
  }: LintConfig): LintConfig => ({
    ...rest,
    ...(rules && {
      rules: Object.fromEntries(
        Object.entries(rules).filter(
          ([name]) =>
            !name.includes("/") || plugins.has(name.split("/")[0] ?? ""),
        ),
      ),
    }),
    ...(overrides && { overrides: overrides.map(strip) }),
  });
  return strip(config);
}
