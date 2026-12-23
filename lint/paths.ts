import path from "node:path";
import type {
  ExportAllDeclaration,
  ExportNamedDeclaration,
  ImportDeclaration,
  ImportExpression,
  ImportType,
  Node,
  Specifier,
  Visitors,
} from "./plugin-types.ts";
import { resolveAlias, resolveWorkspacePackage } from "./workspaces.ts";

const SOURCE_EXTENSION = /\.(?:d\.)?[cm]?[jt]sx?$/;
/** A file that a test runner starts. */
export const TEST_FILE = /\.test\.[cm]?[jt]sx?$/;

/** A file that only tests import, such as `test-services.ts` or `test-fixtures/user.ts`. */
const isTestSupport = (parts: string[]) =>
  (parts.at(-1) ?? "").startsWith("test-") ||
  parts.slice(0, -1).includes("test-fixtures");

export interface FileDescription {
  workspace: string;
  inSrc: string;
  file: string;
  base: string;
  /** Test code: a test file or a test support file. The architecture rules use it. */
  isTest: boolean;
  /** A test file only. The other rules also check test support files. */
  isTestFile: boolean;
  feature: string | null;
  role: string | null;
}

/**
 * Describe a file by its place in `<workspace>/src/features/<feature>/<role>/`.
 * Returns null for files outside a `src/` directory.
 */
export function describeFile(filename: string): FileDescription | null {
  const normalized = filename.split(path.sep).join("/");
  const match = normalized.match(/^(.*)\/src\/(.*)$/);
  if (!match) {
    return null;
  }

  const workspace = match[1] ?? "";
  const inSrc = match[2] ?? "";
  const parts = inSrc.split("/");
  const file = parts.at(-1) ?? "";
  const isTestFile = TEST_FILE.test(file);
  // `foo-logic.test.ts` and `foo-logic.ts` both have the base `foo-logic`.
  const base = file.replace(SOURCE_EXTENSION, "").replace(/\.test$/, "");
  const inFeature = parts[0] === "features" && parts.length >= 3;

  return {
    workspace,
    inSrc,
    file,
    base,
    isTest: isTestFile || isTestSupport(parts),
    isTestFile,
    feature: inFeature ? (parts[1] ?? null) : null,
    // A file directly inside the feature directory has no role.
    role: inFeature && parts.length > 3 ? (parts[2] ?? null) : null,
  };
}

/**
 * The file that an import names: a relative path, a tsconfig.json path alias
 * or a workspace package. Returns null for the import of an outside package.
 */
export function resolveImport(
  filename: string,
  source: unknown,
): string | null {
  if (typeof source !== "string") {
    return null;
  }
  if (source.startsWith(".")) {
    return path.resolve(path.dirname(filename), source);
  }
  const aliased = resolveAlias(filename, source);
  if (aliased) {
    return aliased;
  }
  if (source.startsWith("@/")) {
    const workspace = filename
      .split(path.sep)
      .join("/")
      .match(/^(.*\/client)\/src\//)?.[1];
    return workspace ? path.resolve(workspace, "src", source.slice(2)) : null;
  }
  return resolveWorkspacePackage(filename, source);
}

/** The listed paths are relative to `src/`. */
/** An entry that ends with `/` lists each file in that directory. */
export function isListed(
  description: FileDescription,
  list: readonly string[],
): boolean {
  const withoutExtension = description.inSrc.replace(SOURCE_EXTENSION, "");
  return list.some((entry) =>
    entry.endsWith("/")
      ? description.inSrc.startsWith(entry)
      : entry.replace(SOURCE_EXTENSION, "") === withoutExtension,
  );
}

export function camelCase(name: string): string {
  return name.replace(/-([a-z0-9])/g, (_match, letter) => letter.toUpperCase());
}

const names = (specifiers: Specifier[]) =>
  specifiers.map(
    (specifier) => specifier.imported?.name ?? specifier.local?.name,
  );

/** `import("./types.js").Billing.Id` imports `Billing`. */
export function importTypeName(node: ImportType): string | undefined {
  let name = node.qualifier;
  while (name?.left) {
    name = name.left;
  }
  return name?.name;
}

/**
 * Report every import in a file, including re-exports, dynamic imports and
 * type expressions such as `import("./types.js").Note`.
 * `visit` receives the AST node, the import source, and the imported names
 * (null when the names are not listed, as in `import *`, `import()` or
 * `typeof import()`).
 */
export function importVisitors(
  visit: (
    node: Node,
    source: string,
    names: (string | undefined)[] | null,
  ) => void,
): Visitors {
  return {
    ImportDeclaration(node: ImportDeclaration) {
      visit(node, node.source.value, names(node.specifiers));
    },
    ExportNamedDeclaration(node: ExportNamedDeclaration) {
      if (node.source) {
        visit(node, node.source.value, null);
      }
    },
    ExportAllDeclaration(node: ExportAllDeclaration) {
      visit(node, node.source.value, null);
    },
    ImportExpression(node: ImportExpression) {
      if (node.source.type === "Literal") {
        visit(node, node.source.value, null);
      }
    },
    TSImportType(node: ImportType) {
      const name = importTypeName(node);
      visit(node, node.source.value, name ? [name] : null);
    },
  };
}
