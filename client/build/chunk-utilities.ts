import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { extname, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { compile, optimize } from "@tailwindcss/node";
import { Scanner } from "@tailwindcss/oxide";
import type { Plugin } from "vite";
import {
  type CssItem,
  parseTopLevelCssItems,
  TAILWIND_UTILITY_LAYER_DECLARATION,
  transformTailwindResponsiveLayers,
} from "./tailwind-responsive-layers.ts";

/**
 * Ships Tailwind utilities per output chunk instead of in one stylesheet.
 *
 * The foundation sheet (`theme.css`: tokens, reset, fonts, `@property`) has
 * no scanned utilities, because coss.css imports Tailwind with
 * `source(none)`. Each chunk gets a sheet with the utilities of the source
 * files in that chunk. A lazy chunk brings what it can render and nothing
 * else. The sheets compose because `tailwind-responsive-layers.ts` puts the
 * utilities in cascade layers that `theme.css` declares in order.
 *
 * The sheet of a chunk is a CSS asset in the chunk's
 * `viteMetadata.importedCss`. The HTML entry links it, a dynamic import
 * preloads it, and the manifest lists it in `css`.
 *
 * `vite serve` has no chunks. It appends one sheet of all source files to
 * each foundation stylesheet that it compiles.
 */

const clientDir = fileURLToPath(new URL("..", import.meta.url));
const THEME_PATH = fileURLToPath(
  new URL("../src/features/core/ui/theme.css", import.meta.url),
);
const SCANNABLE_EXTENSIONS = new Set(["ts", "tsx", "js", "jsx", "mjs", "html"]);
const CSS_MODULE_ID = /\.css(?:\?|$)|&lang\.css/;
const MAX_CACHED_SHEETS = 300;
const DEV_SCAN_SOURCES = [
  { base: `${clientDir}src`, pattern: "**/*", negated: false },
  { base: clientDir, pattern: "index.html", negated: false },
];

/** `raw` is CSS for the dev server, which Vite processes further. */
type SheetOutput = "raw" | "optimized" | "minified";

function isLayerOrderStatement(item: CssItem) {
  return item.kind === "statement" && /^@layer\b/.test(item.raw);
}

// The layers whose blocks list custom property declarations, one per line.
const DECLARATION_LAYER_HEADER = /^@layer\s+(?:theme|properties)$/;
const CUSTOM_PROPERTY_DECLARATION = /^--[\w-]+\s*:.*;$/;

function getDeclarationLines(item: CssItem) {
  return DECLARATION_LAYER_HEADER.test(item.header)
    ? item.body
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => CUSTOM_PROPERTY_DECLARATION.test(line))
    : [];
}

/**
 * The `theme` and `properties` blocks of a sheet list each token and property
 * that its utilities use. Drop the declarations that the foundation has; a
 * block with nothing left goes away.
 */
function dropKnownDeclarations(item: CssItem, known: Set<string>) {
  if (!DECLARATION_LAYER_HEADER.test(item.header)) {
    return item.raw;
  }
  const raw = item.raw
    .split("\n")
    .filter((line) => !known.has(line.trim()))
    .join("\n");
  return getDeclarationLines({ ...item, body: raw }).length > 0 ? raw : null;
}

function modifiedTimes(files: Iterable<string>) {
  const times = new Map<string, number>();
  for (const file of files) {
    try {
      times.set(file, statSync(file).mtimeMs);
    } catch {
      times.set(file, -1);
    }
  }
  return times;
}

interface Foundation {
  css: string;
  /** The top-level rules of the foundation sheet. */
  items: Set<string>;
  /** The custom property declarations of its `theme` and `properties` layers. */
  declarations: Set<string>;
  dependencies: Map<string, number>;
}

/** Compiles utilities on `theme.css`, without what the foundation has. */
export class UtilitySheets {
  private foundation: Foundation | null = null;
  private loadingFoundation: Promise<Foundation> | null = null;
  private readonly sheets = new Map<string, string>();
  private readonly fileCandidates = new Map<
    string,
    { mtimeMs: number; size: number; candidates: string[] }
  >();
  private readonly scanner = new Scanner({});

  /** A new compiler for each sheet: `build` adds to the earlier calls. */
  private async compileTheme() {
    const dependencies = new Set<string>();
    const compiler = await compile(`@import ${JSON.stringify(THEME_PATH)};`, {
      base: clientDir,
      onDependency: (file) => dependencies.add(file),
      shouldRewriteUrls: true,
    });
    return { compiler, dependencies };
  }

  private async loadFoundation(): Promise<Foundation> {
    const { compiler, dependencies } = await this.compileTheme();
    const css = compiler.build([]);
    const items = parseTopLevelCssItems(css);
    this.sheets.clear();
    return {
      css,
      items: new Set(items.map((item) => item.raw)),
      declarations: new Set(items.flatMap(getDeclarationLines)),
      dependencies: modifiedTimes(dependencies),
    };
  }

  private isFoundationStale(foundation: Foundation) {
    for (const [file, mtimeMs] of foundation.dependencies) {
      if (modifiedTimes([file]).get(file) !== mtimeMs) {
        return true;
      }
    }
    return false;
  }

  async getFoundation(): Promise<Foundation> {
    if (this.foundation && !this.isFoundationStale(this.foundation)) {
      return this.foundation;
    }
    this.loadingFoundation ??= this.loadFoundation()
      .then((foundation) => {
        this.foundation = foundation;
        return foundation;
      })
      .finally(() => {
        this.loadingFoundation = null;
      });
    return this.loadingFoundation;
  }

  getFileCandidates(file: string): string[] {
    let stat;
    try {
      stat = statSync(file);
    } catch {
      return [];
    }
    const cached = this.fileCandidates.get(file);
    if (cached?.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
      return cached.candidates;
    }
    const candidates = [
      ...new Set(
        this.scanner
          .getCandidatesWithPositions({
            content: readFileSync(file, "utf8"),
            extension: extname(file).slice(1),
          })
          .map(({ candidate }) => candidate),
      ),
    ];
    this.fileCandidates.set(file, {
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      candidates,
    });
    return candidates;
  }

  /**
   * The theme tokens, utilities, and `@property` rules of the candidates
   * that the foundation does not have, in the responsive layers. Empty when
   * no utility matches.
   */
  async buildSheet(
    candidates: Iterable<string>,
    output: SheetOutput,
  ): Promise<string> {
    const sorted = [...new Set(candidates)].toSorted();
    const key = createHash("sha1")
      .update(`${output}\n${sorted.join(" ")}`)
      .digest("hex");
    const foundation = await this.getFoundation();
    const cached = this.sheets.get(key);
    if (cached !== undefined) {
      return cached;
    }

    const { compiler } = await this.compileTheme();
    // The foundation has the base layer, the fonts, and each rule that no
    // utility changes. The layer order statements stay, so that a sheet that
    // applies before the foundation still orders its layers.
    const rules: string[] = [];
    let hasRules = false;
    for (const item of parseTopLevelCssItems(compiler.build(sorted))) {
      if (isLayerOrderStatement(item)) {
        rules.push(item.raw);
      } else if (!foundation.items.has(item.raw)) {
        const raw = dropKnownDeclarations(item, foundation.declarations);
        if (raw !== null) {
          rules.push(raw);
          hasRules = true;
        }
      }
    }
    let sheet = "";
    if (hasRules) {
      sheet = transformTailwindResponsiveLayers(rules.join("\n"));
      if (output !== "raw") {
        sheet = optimize(sheet, { minify: output === "minified" }).code;
      }
    }
    if (this.sheets.size >= MAX_CACHED_SHEETS) {
      // A watch build makes a new sheet for each edit.
      this.sheets.delete(this.sheets.keys().next().value!);
    }
    this.sheets.set(key, sheet);
    return sheet;
  }
}

interface BundleChunk {
  fileName: string;
  moduleIds: string[];
  facadeModuleId?: string | null;
  isEntry: boolean;
  imports: string[];
  dynamicImports: string[];
}

function getChunkSourceFiles(chunk: BundleChunk) {
  const files = new Set<string>();
  for (const id of [...chunk.moduleIds, chunk.facadeModuleId]) {
    if (!id || id.startsWith("\0")) {
      continue;
    }
    const file = id.split("?")[0]!;
    if (
      !file.includes("/node_modules/") &&
      SCANNABLE_EXTENSIONS.has(extname(file).slice(1))
    ) {
      files.add(file);
    }
  }
  return [...files];
}

/**
 * The candidates of the sheet of each chunk, by the file name of the chunk.
 *
 * - An entry chunk: its own modules and its full static import closure,
 *   because a page loads them together.
 * - Another chunk: its own modules, less the candidates that each entry that
 *   reaches it (statically or dynamically) already loads. An import then
 *   loads the sheets of the chunks that it brings. A candidate repeats only
 *   in chunks that are not entries and that share it.
 */
function planChunkCandidates(
  chunks: Record<string, BundleChunk>,
  getOwnCandidates: (chunk: BundleChunk) => Set<string>,
) {
  const list = Object.values(chunks);
  const walk = (root: BundleChunk, followDynamic: boolean) => {
    const seen = new Set<BundleChunk>([root]);
    for (const chunk of seen) {
      const names = followDynamic
        ? [...chunk.imports, ...chunk.dynamicImports]
        : chunk.imports;
      for (const name of names) {
        const next = chunks[name];
        if (next) {
          seen.add(next);
        }
      }
    }
    return seen;
  };
  const own = new Map(list.map((chunk) => [chunk, getOwnCandidates(chunk)]));

  const entries = list
    .filter((chunk) => chunk.isEntry)
    .map((root) => {
      const candidates = new Set<string>();
      for (const chunk of walk(root, false)) {
        for (const candidate of own.get(chunk)!) {
          candidates.add(candidate);
        }
      }
      return { root, candidates, reachable: walk(root, true) };
    });

  const plan = new Map<string, Set<string>>();
  for (const chunk of list) {
    const entry = entries.find(({ root }) => root === chunk);
    if (entry) {
      plan.set(chunk.fileName, entry.candidates);
      continue;
    }
    const loaders = entries.filter(({ reachable }) => reachable.has(chunk));
    plan.set(
      chunk.fileName,
      new Set(
        [...own.get(chunk)!].filter(
          (candidate) =>
            loaders.length === 0 ||
            !loaders.every((loader) => loader.candidates.has(candidate)),
        ),
      ),
    );
  }
  return plan;
}

function createBuildPlugin(): Plugin {
  const sheets = new UtilitySheets();
  let minify = true;
  let plan: Map<string, Set<string>> | null = null;

  return {
    name: "chunk-utilities",
    apply: "build",
    // After `vite:css-post`, so that the sheet comes after the chunk's own
    // CSS in `importedCss`.
    enforce: "post",
    configResolved(config) {
      minify = config.build.cssMinify !== false;
    },
    renderStart() {
      plan = null;
    },
    async renderChunk(_code, chunk, _outputOptions, meta) {
      // The sheet is made before the chunk hashes are final. A changed sheet
      // name then changes the hash of its chunk and of each chunk that
      // imports it. `meta.chunks` is the full rendered graph.
      plan ??= planChunkCandidates(
        meta.chunks as unknown as Record<string, BundleChunk>,
        (graphChunk) => {
          const candidates = new Set<string>();
          for (const file of getChunkSourceFiles(graphChunk)) {
            for (const candidate of sheets.getFileCandidates(file)) {
              candidates.add(candidate);
            }
          }
          return candidates;
        },
      );
      const candidates = plan.get(chunk.fileName);
      if (!candidates) {
        this.error(`${chunk.fileName} is not in the rendered chunk graph.`);
      }
      const sheet = await sheets.buildSheet(
        candidates,
        minify ? "minified" : "optimized",
      );
      if (sheet) {
        const referenceId = this.emitFile({
          type: "asset",
          name: `${chunk.name}.utilities.css`,
          source: sheet,
        });
        chunk.viteMetadata!.importedCss.add(this.getFileName(referenceId));
      }
      return null;
    },
  };
}

/**
 * The one sheet of the dev server: each source file of `client/src` and
 * `client/index.html`, after each foundation stylesheet. The files are watch
 * files of the foundation module, so a change updates the sheet with the CSS
 * hot update of Tailwind.
 */
function createDevPlugin(): Plugin {
  const sheets = new UtilitySheets();
  const candidates = new Set<string>();
  let scanner: Scanner | null = null;

  return {
    name: "dev-utilities",
    apply: "serve",
    // After Tailwind in the plugin list, so this gets the compiled foundation.
    enforce: "pre",
    async transform(code, id) {
      if (
        !CSS_MODULE_ID.test(id) ||
        !code.includes(TAILWIND_UTILITY_LAYER_DECLARATION)
      ) {
        return null;
      }
      scanner ??= new Scanner({ sources: DEV_SCAN_SOURCES });
      for (const candidate of scanner.scan()) {
        candidates.add(candidate);
      }
      for (const file of scanner.files) {
        this.addWatchFile(file);
      }
      for (const glob of scanner.globs) {
        if (!glob.pattern.startsWith("!")) {
          this.addWatchFile(
            posix.join(glob.base.replaceAll("\\", "/"), glob.pattern),
          );
        }
      }
      const sheet = await sheets.buildSheet(candidates, "raw");
      return { code: `${code}\n${sheet}`, map: null };
    },
  };
}

export function chunkUtilities(): Plugin[] {
  return [createBuildPlugin(), createDevPlugin()];
}
