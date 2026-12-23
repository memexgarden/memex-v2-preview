import { posix } from "path";
import type { Plugin, Rollup } from "vite";
import {
  SIDEBAR_RUNTIME_CHUNK_REGISTRY_GLOBAL,
  SIDEBAR_RUNTIME_DRAWER_META_FILE_NAME,
  SIDEBAR_RUNTIME_SHARED_MODULE_IDS,
  type SidebarRuntimeDrawerBuildMeta,
} from "./sidebar-runtime-stages";

// A WebView page's CSP can block every script URL and `eval`, but not the
// app's `injectJavaScript`. The core entry and lazy drawer build together as
// CommonJS chunks. This plugin turns each chunk into a classic script that
// registers with the core stage's chunk registry (`sidebar-runtime/chunk-loader.ts`):
//
//   globalThis.__memexSidebarChunks.define("<id>", function (require, exports, module) { … })
//
// A chunk's id is its file name in the build output. Its static `require`
// calls resolve through the registry; its dynamic imports become
// `globalThis.__memexSidebarChunks.import("<id>")`, which asks the app to
// inject the missing chunks. The entry chunk also hands the registry the
// static chunk graph and runs itself once it is defined.

export interface MobileChunkLoaderPluginOptions {
  /** Modules the core stage registers; anything else external fails the build. */
  sharedModuleIds?: readonly string[];
  metaFileName?: string;
  /**
   * An export of the entry chunk that the entry script calls each time it
   * runs. The registry runs a chunk once, so an entry injected again still
   * gets to act.
   */
  entryMainExport?: string;
  /** Records the chunk that holds each of these modules in the meta, by name. */
  namedChunks?: Record<string, string>;
}

const REGISTRY = `globalThis.${SIDEBAR_RUNTIME_CHUNK_REGISTRY_GLOBAL}`;

// Rolldown's CommonJS output for `import('./chunk.js')`, minified or not:
//   Promise.resolve().then(() => require("./chunk.js"))
//   Promise.resolve().then(() => __toESM(require("./chunk.js").default))
//   Promise.resolve().then(() => /* @__PURE__ */ __toESM(require("./chunk.js").default))
//   Promise.resolve().then(function() { return require("./chunk.js") })
// Only the `Promise.resolve()` part is rewritten, to
// `globalThis.__memexSidebarChunks.import("<id>")`: once that resolves the
// chunk is defined, so the unchanged callback's `require` returns it.
const DYNAMIC_CHUNK_IMPORT_PATTERN =
  /Promise\.resolve\(\)(\.then\(\s*(?:\(\s*\)\s*=>\s*|function\s*\(\s*\)\s*\{\s*return\s+)(?:\/\*[^*]*\*\/\s*)?(?:[\w$.]+\(\s*)?require\(\s*(["'`])(\.{1,2}\/[^"'`]+?)\2\s*\))/g;

function resolveChunkSpecifier(fromChunkId: string, specifier: string) {
  return posix.normalize(posix.join(posix.dirname(fromChunkId), specifier));
}

/**
 * Whether the final code of a chunk still names another chunk. Rolldown lists a
 * dynamic import in `dynamicImports` also after it removed its unused caller.
 */
const namesChunk = (chunk: Pick<Rollup.OutputChunk, "code">, id: string) =>
  chunk.code.includes(posix.basename(id));

/** The chunks that the entry can load, through static and dynamic imports. */
function reachableChunkIds(
  chunks: Rollup.OutputChunk[],
  entryChunkId: string,
): Set<string> {
  const byId = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
  const reached = new Set<string>();
  const open = [entryChunkId];
  for (let id = open.pop(); id !== undefined; id = open.pop()) {
    const chunk = byId.get(id);
    if (!chunk || reached.has(id)) continue;
    reached.add(id);
    open.push(
      ...chunk.imports,
      ...chunk.dynamicImports.filter((targetId) => namesChunk(chunk, targetId)),
    );
  }
  return reached;
}

/**
 * Rewrites the dynamic chunk imports of one chunk. Throws when a dynamic
 * import of the chunk was not rewritten, so the drawer never ships a
 * `require` of a chunk the registry would not have.
 */
export function rewriteDynamicChunkImports(
  chunk: Pick<
    Rollup.OutputChunk,
    "fileName" | "code" | "imports" | "dynamicImports"
  >,
  chunkIds: ReadonlySet<string>,
): string {
  const rewritten = new Set<string>();
  const code = chunk.code.replace(
    DYNAMIC_CHUNK_IMPORT_PATTERN,
    (_match, callback: string, _quote: string, specifier: string) => {
      const targetId = resolveChunkSpecifier(chunk.fileName, specifier);
      if (!chunkIds.has(targetId)) {
        throw new Error(
          `[mobile-chunk-loader] ${chunk.fileName} imports "${specifier}", which is not a chunk of this build`,
        );
      }
      rewritten.add(targetId);
      return `${REGISTRY}.import(${JSON.stringify(targetId)})${callback}`;
    },
  );
  // A dynamic import of a module in this chunk, or in a chunk it already
  // requires statically, needs no load.
  const missed = Array.from(new Set(chunk.dynamicImports)).filter(
    (targetId) =>
      !rewritten.has(targetId) &&
      namesChunk(chunk, targetId) &&
      targetId !== chunk.fileName &&
      !chunk.imports.includes(targetId),
  );
  if (missed.length > 0) {
    throw new Error(
      `[mobile-chunk-loader] ${chunk.fileName} has dynamic imports that were not rewritten: ${missed.join(", ")}`,
    );
  }
  return code;
}

/** Wraps chunk code as a classic script that registers with the registry. */
export function wrapChunkCode(params: {
  chunkId: string;
  code: string;
  entry?: { staticGraph: Record<string, string[]>; mainExport?: string };
}): string {
  const id = JSON.stringify(params.chunkId);
  // The prefix shares the first line, so source map lines stay in place.
  const define = `${REGISTRY}.define(${id},function(require,exports,module){${params.code}\n});`;
  if (!params.entry) {
    return `${define}\n`;
  }
  const runEntry = `${REGISTRY}.runEntry(${id})`;
  const run = params.entry.mainExport
    ? `${runEntry}[${JSON.stringify(params.entry.mainExport)}]();`
    : `${runEntry};`;
  return `${REGISTRY}.setChunkGraph(${JSON.stringify(params.entry.staticGraph)});${define}\n${run}\n`;
}

/** Rewrites, wraps and maps every chunk of a CommonJS bundle in place. */
export function transformChunkBundle(
  bundle: Rollup.OutputBundle,
  options: {
    sharedModuleIds: readonly string[];
    entryMainExport?: string;
    namedChunks?: Record<string, string>;
  },
): SidebarRuntimeDrawerBuildMeta {
  const builtChunks = Object.values(bundle).filter(
    (output): output is Rollup.OutputChunk => output.type === "chunk",
  );
  const entries = builtChunks.filter((chunk) => chunk.isEntry);
  if (entries.length !== 1) {
    throw new Error(
      `[mobile-chunk-loader] expected one entry chunk, got ${entries.length}`,
    );
  }
  const entryChunkId = entries[0].fileName;
  // Nothing can load the other chunks, so the app does not ship them.
  const chunkIds = reachableChunkIds(builtChunks, entryChunkId);
  for (const chunk of builtChunks) {
    if (!chunkIds.has(chunk.fileName)) delete bundle[chunk.fileName];
  }
  const chunks = builtChunks.filter((chunk) => chunkIds.has(chunk.fileName));
  const sharedModuleIds = new Set(options.sharedModuleIds);

  const staticGraph: Record<string, string[]> = {};
  for (const chunk of chunks) {
    const unsharedExternals = chunk.imports.filter(
      (id) => !chunkIds.has(id) && !sharedModuleIds.has(id),
    );
    if (unsharedExternals.length > 0) {
      throw new Error(
        `[mobile-chunk-loader] ${chunk.fileName} requires modules the core stage does not share: ${unsharedExternals.join(", ")}`,
      );
    }
    staticGraph[chunk.fileName] = chunk.imports.filter((id) =>
      chunkIds.has(id),
    );
  }

  const namedChunkIds: Record<string, string> = {};
  for (const [name, moduleId] of Object.entries(options.namedChunks ?? {})) {
    const chunk = chunks.find((candidate) =>
      candidate.moduleIds.includes(moduleId),
    );
    if (!chunk) {
      throw new Error(
        `[mobile-chunk-loader] no chunk holds the "${name}" module ${moduleId}`,
      );
    }
    namedChunkIds[name] = chunk.fileName;
  }
  if (
    options.entryMainExport &&
    !entries[0].exports.includes(options.entryMainExport)
  ) {
    throw new Error(
      `[mobile-chunk-loader] the entry ${entryChunkId} does not export "${options.entryMainExport}"`,
    );
  }

  for (const chunk of chunks) {
    const code = rewriteDynamicChunkImports(chunk, chunkIds);
    chunk.code = wrapChunkCode({
      chunkId: chunk.fileName,
      code,
      entry:
        chunk.fileName === entryChunkId
          ? { staticGraph, mainExport: options.entryMainExport }
          : undefined,
    });
  }

  return {
    entryChunkId,
    staticGraph,
    chunks: chunks.map((chunk) => chunk.fileName),
    ...(options.namedChunks ? { namedChunkIds } : {}),
  };
}

export function createMobileChunkLoaderPlugin(
  options: MobileChunkLoaderPluginOptions = {},
): Plugin {
  const sharedModuleIds =
    options.sharedModuleIds ?? SIDEBAR_RUNTIME_SHARED_MODULE_IDS;
  const metaFileName =
    options.metaFileName ?? SIDEBAR_RUNTIME_DRAWER_META_FILE_NAME;
  return {
    name: "memex-mobile-chunk-loader",
    apply: "build",
    generateBundle: {
      // After minification, so the code it rewrites is the final code.
      order: "post",
      handler(outputOptions, bundle) {
        if (outputOptions.format !== "cjs") {
          this.error(
            `[mobile-chunk-loader] needs the cjs output format, got ${outputOptions.format}`,
          );
        }
        const meta = transformChunkBundle(bundle, {
          sharedModuleIds,
          entryMainExport: options.entryMainExport,
          namedChunks: options.namedChunks,
        });
        this.emitFile({
          type: "asset",
          fileName: metaFileName,
          source: `${JSON.stringify(meta, null, 4)}\n`,
        });
      },
    },
  };
}
