/**
 * What a project adds to the lint rules, in `lint.project.json` at the root of
 * the repository. `.oxlintrc.json` comes from the template, so a project has
 * no other place for a role or a shared feature of its own.
 *
 * A value here adds to a list of the template's lint rules, in `.oxlintrc.json`
 * or `lint/api-route-lists.json`, and cannot remove one. Each key loosens a
 * rule, with three exceptions: `removedNames` makes lint stricter,
 * `effectSourceRoots` adds folders to `pnpm run check:effect`, so it makes that
 * check stricter, and `responsiveDialog` changes only the import that a
 * message names. A project can also run oxlint a second time with its own
 * config. docs/agents/sync.md has both.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const FILE = "lint.project.json";
const LISTS = [
  "compositionFiles",
  "coreServiceFeatures",
  "removedNames",
  "roles",
  "sharedFeatures",
  "sharedRoles",
  "srcRootFiles",
];

/** A write route that changes no cached data, such as `POST /api/session`. */
export interface NoCacheRoute {
  route: string;
  reason: string;
}

/** A frontend file whose Logic loads server data itself, from the repository root. */
export interface LocalLoad {
  file: string;
  reason: string;
}

/** A frontend file that uses the stock dialog or drawer, from the repository root. */
interface RawDialog {
  file: string;
  reason: string;
}

export interface ProjectOptions {
  compositionFiles: string[];
  /** Features whose Services each Storage and Service class may depend on. */
  coreServiceFeatures: string[];
  /** Folders from the repository root that `pnpm run check:effect` also reads. */
  effectSourceRoots: string[];
  localLoads: LocalLoad[];
  noCacheRoutes: NoCacheRoute[];
  /** This list only gets shorter: an entry that nothing needs stops lint. */
  rawDialogs: RawDialog[];
  /** The import path of the project's own responsive dialog. */
  responsiveDialog?: string;
  /** Names that the project deleted, which no code may use again. */
  removedNames: string[];
  roles: string[];
  rolesByFeature: Record<string, string[]>;
  sharedFeatures: string[];
  /**
   * Role directories whose files may import the same role of each feature,
   * such as old black box tests that share page objects.
   */
  sharedRoles: string[];
  srcRootFiles: string[];
  /**
   * Lets a feature use another feature's Storage outside a transaction, through
   * the methods it selects from the owner's public `<Name>StorageInterface`.
   */
  storageContracts: boolean;
}

/** Each entry of a list with reasons names its subject and gives the reason. */
const REASON_LISTS: Record<string, string> = {
  localLoads: "file",
  noCacheRoutes: "route",
  rawDialogs: "file",
};

const isFolderPath = (value: string) => {
  const folder = value.replace(/\/$/, "");
  // Git gives paths with one `/` between parts, so the check could not match a
  // root such as `client//web`, and would skip its files with no error.
  return (
    !/[\\*?[]/.test(folder) &&
    !folder.split("/").some((part) => ["", ".", ".."].includes(part))
  );
};
const isNames = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((name) => typeof name === "string");
const isReasonList = (value: unknown, subject: string) =>
  Array.isArray(value) &&
  value.every(
    (entry: unknown) =>
      typeof entry === "object" &&
      entry !== null &&
      typeof (entry as Record<string, unknown>)[subject] === "string" &&
      typeof (entry as Record<string, unknown>)["reason"] === "string" &&
      ((entry as Record<string, string>)["reason"] ?? "").trim() !== "",
  );
const isNamesByFeature = (value: unknown) =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  Object.values(value).every(isNames);

/** A wrong key stops lint. Without this, a typo looks like a rule that passes. */
function validate(options: object) {
  for (const [key, value] of Object.entries(options)) {
    const subject = REASON_LISTS[key];
    if (key === "rolesByFeature") {
      if (!isNamesByFeature(value)) {
        throw new Error(`${FILE}: "${key}" must map a feature to its roles.`);
      }
    } else if (key === "storageContracts") {
      if (typeof value !== "boolean") {
        throw new Error(`${FILE}: "${key}" must be true or false.`);
      }
    } else if (key === "responsiveDialog") {
      if (typeof value !== "string" || value.trim() === "") {
        throw new Error(`${FILE}: "${key}" must be an import path.`);
      }
    } else if (key === "effectSourceRoots") {
      if (!isNames(value) || !value.every(isFolderPath)) {
        throw new Error(
          `${FILE}: each entry of "${key}" must be a folder path from the repository root, such as "client/touchpoints/web".`,
        );
      }
    } else if (subject) {
      if (!isReasonList(value, subject)) {
        throw new Error(
          `${FILE}: each entry of "${key}" must have "${subject}" and a "reason".`,
        );
      }
    } else if (!LISTS.includes(key)) {
      throw new Error(`${FILE}: unknown key "${key}".`);
    } else if (!isNames(value)) {
      throw new Error(`${FILE}: "${key}" must be a list of names.`);
    }
  }
}

/** Lint never opens a deleted file, so no rule can report its entry. */
function checkFiles({
  root,
  key,
  entries,
}: {
  root: string;
  key: string;
  entries: string[];
}) {
  for (const entry of entries) {
    if (!existsSync(path.join(root, entry))) {
      throw new Error(
        `${FILE}: "${key}" lists ${entry}, which does not exist. Remove the entry.`,
      );
    }
  }
}

export function readProjectOptions(root: string): ProjectOptions {
  const file = path.join(root, FILE);
  const options = (
    existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {}
  ) as Partial<ProjectOptions>;
  validate(options);
  checkFiles({
    root,
    key: "rawDialogs",
    entries: (options.rawDialogs ?? []).map((dialog) => dialog.file),
  });
  checkFiles({
    root,
    key: "effectSourceRoots",
    entries: options.effectSourceRoots ?? [],
  });
  return {
    compositionFiles: [],
    coreServiceFeatures: [],
    effectSourceRoots: [],
    localLoads: [],
    noCacheRoutes: [],
    rawDialogs: [],
    removedNames: [],
    roles: [],
    rolesByFeature: {},
    sharedFeatures: [],
    sharedRoles: [],
    srcRootFiles: [],
    storageContracts: false,
    ...options,
  };
}

/** A project that has no file reads the empty lists. */
export const projectOptions = readProjectOptions(
  fileURLToPath(new URL("..", import.meta.url)),
);
