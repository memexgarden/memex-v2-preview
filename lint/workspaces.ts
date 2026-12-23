// How an import reaches a file in this workspace or in another one: through a
// path alias of the nearest tsconfig.json, or through the package name of a
// workspace that node_modules links.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";

interface Alias {
  prefix: string;
  wildcard: boolean;
  targets: string[];
}

interface Aliases {
  baseDirectory: string;
  aliases: Alias[];
}

export interface WorkspacePackage {
  name: string;
  /** The keys of `exports`, such as `./features/core/logic/logic`. */
  exports: string[];
}

/** Remove comments and trailing commas, which tsconfig.json may contain. */
function parseJsonc(text: string): unknown {
  let output = "";
  let inString = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const next = text[index + 1];
    if (inString) {
      output += char;
      if (char === "\\") {
        output += next ?? "";
        index += 1;
      } else if (char === '"') {
        inString = false;
      }
    } else if (char === '"') {
      inString = true;
      output += char;
    } else if (char === "/" && next === "/") {
      while (index < text.length && text[index] !== "\n") {
        index += 1;
      }
      output += "\n";
    } else if (char === "/" && next === "*") {
      index = text.indexOf("*/", index + 2) + 1;
      if (index === 0) {
        break;
      }
    } else {
      output += char;
    }
  }
  return JSON.parse(output.replace(/,(\s*[}\]])/g, "$1"));
}

interface CompilerOptions {
  baseUrl?: string;
  paths?: Record<string, string[]>;
}

interface Tsconfig {
  extends?: string | string[];
  compilerOptions?: CompilerOptions;
}

interface ResolvedOptions {
  /** The absolute `baseUrl`, which a child config inherits. */
  baseUrl?: string;
  paths?: Record<string, string[]>;
  /** The directory of the config that declares `paths`. */
  pathsDirectory?: string;
}

/**
 * The `baseUrl` and `paths` of a tsconfig.json, merged over the configs it
 * extends, as TypeScript merges them. A package such as `expo/tsconfig.base`
 * is skipped: it gives a project no alias of its own.
 */
function readOptions(file: string, seen = new Set<string>()): ResolvedOptions {
  if (seen.has(file) || !existsSync(file)) {
    return {};
  }
  seen.add(file);
  const config = parseJsonc(readFileSync(file, "utf8")) as Tsconfig;
  const directory = path.dirname(file);
  const inherited = [config.extends ?? []]
    .flat()
    .filter((parent) => parent.startsWith("."))
    .map((parent) =>
      readOptions(
        path.resolve(
          directory,
          parent.endsWith(".json") ? parent : `${parent}.json`,
        ),
        seen,
      ),
    )
    .reduce<ResolvedOptions>(
      (merged, parent) => ({ ...merged, ...definedOptions(parent) }),
      {},
    );
  const options = config.compilerOptions ?? {};
  return {
    ...inherited,
    ...(options.baseUrl !== undefined && {
      baseUrl: path.resolve(directory, options.baseUrl),
    }),
    ...(options.paths && { paths: options.paths, pathsDirectory: directory }),
  };
}

const definedOptions = (options: ResolvedOptions) =>
  Object.fromEntries(
    Object.entries(options).filter(([, value]) => value !== undefined),
  );

function readAliases(file: string): Aliases | null {
  const options = readOptions(file);
  if (!options.paths) {
    return null;
  }
  return {
    // `paths` resolve from `baseUrl` when one is set, otherwise from the
    // config that declares them.
    baseDirectory: options.baseUrl ?? options.pathsDirectory ?? "",
    aliases: Object.entries(options.paths)
      .map(([pattern, targets]) => ({
        prefix: pattern.replace(/\*$/, ""),
        wildcard: pattern.endsWith("*"),
        targets,
      }))
      // The longest prefix wins, as in TypeScript.
      .toSorted((a, b) => b.prefix.length - a.prefix.length),
  };
}

const aliasesByDirectory = new Map<string, Aliases | null>();

function nearestAliases(directory: string): Aliases | null {
  const cached = aliasesByDirectory.get(directory);
  if (cached !== undefined) {
    return cached;
  }
  const file = path.join(directory, "tsconfig.json");
  const parent = path.dirname(directory);
  const aliases = existsSync(file)
    ? readAliases(file)
    : parent === directory
      ? null
      : nearestAliases(parent);
  aliasesByDirectory.set(directory, aliases);
  return aliases;
}

/** The file that a tsconfig.json path alias names, or null for no alias. */
export function resolveAlias(filename: string, source: string): string | null {
  const aliases = nearestAliases(path.dirname(filename));
  for (const alias of aliases?.aliases ?? []) {
    const matches = alias.wildcard
      ? source.startsWith(alias.prefix)
      : source === alias.prefix;
    const [target] = alias.targets;
    if (matches && target) {
      return path.resolve(
        aliases?.baseDirectory ?? "",
        target.replace("*", source.slice(alias.prefix.length)),
      );
    }
  }
  return null;
}

const packageName = (source: string) =>
  source
    .split("/")
    .slice(0, source.startsWith("@") ? 2 : 1)
    .join("/");

/**
 * The source file of an import of a workspace package, such as
 * `@app/common/features/core/logic/logic`: the `src/` file that its export
 * names, or else the same path under `src/`, which a build to `dist/` keeps.
 * Returns null for an outside package.
 */
export function resolveWorkspacePackage(
  filename: string,
  source: string,
): string | null {
  if (source.startsWith(".") || source.startsWith("/")) {
    return null;
  }
  const name = packageName(source);
  let directory = path.dirname(filename);
  for (;;) {
    const linked = path.join(directory, "node_modules", name);
    if (existsSync(path.join(linked, "package.json"))) {
      // Keep the importer's spelling of the path, which may pass through a
      // link such as macOS /var, so that workspaces compare as paths.
      const real = path.relative(realpathSync(directory), realpathSync(linked));
      if (real.split(path.sep).includes("node_modules")) {
        return null;
      }
      const subpath = source.slice(name.length + 1);
      const workspace = path.join(directory, real);
      const target = exportSource(workspace, `./${subpath}`);
      return target
        ? path.join(workspace, target)
        : path.join(workspace, "src", subpath);
    }
    const parent = path.dirname(directory);
    if (parent === directory) {
      return null;
    }
    directory = parent;
  }
}

/** The `src/` file that an export of a workspace's package.json names. */
function exportSource(workspace: string, subpath: string): string | null {
  const file = path.join(workspace, "package.json");
  const manifest = JSON.parse(readFileSync(file, "utf8")) as {
    exports?: Record<string, unknown>;
  };
  const targets: string[] = [];
  const collect = (value: unknown) => {
    if (typeof value === "string") {
      targets.push(value);
    } else if (typeof value === "object" && value !== null) {
      Object.values(value).forEach(collect);
    }
  };
  collect(manifest.exports?.[subpath]);
  return targets.find((target) => target.startsWith("./src/")) ?? null;
}

const packages = new Map<string, WorkspacePackage | null>();

/** The package.json of a workspace, the directory that holds its `src/`. */
export function workspacePackage(workspace: string): WorkspacePackage | null {
  const cached = packages.get(workspace);
  if (cached !== undefined) {
    return cached;
  }
  const file = path.join(workspace, "package.json");
  let result: WorkspacePackage | null = null;
  if (existsSync(file)) {
    const manifest = JSON.parse(readFileSync(file, "utf8")) as {
      name?: string;
      exports?: unknown;
    };
    const exports =
      typeof manifest.exports === "object" && manifest.exports !== null
        ? Object.keys(manifest.exports)
        : [];
    result = manifest.name ? { name: manifest.name, exports } : null;
  }
  packages.set(workspace, result);
  return result;
}
