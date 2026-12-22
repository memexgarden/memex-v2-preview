import {
  calculateSha256Base64,
  calculateSha256Hex,
} from "~/features/core/utils/sha256";
import { MobileContentScriptBackgroundLogic } from "../mobile-content-script-background-logic";
import type { MobileContentScriptBackgroundDeps } from "../types";
import { MobileContentScriptStorage } from "../../storage/mobile-content-script-storage";
import type { MobileContentScriptManifest } from "../../types";

export const ORIGIN = "https://memex.test";
export const MANIFEST_URL = `${ORIGIN}/sidebar-runtime/manifest.json`;

/** The phone's disk. A new harness on the same disk is an app restart. */
export class MemoryDisk {
  readonly files = new Map<string, string>();
  readonly items = new Map<string, string>();
  readonly cacheDirectory = "file:///cache/";
  /** Set to make the next metadata writes fail, as on a full disk. */
  metadataWriteError: Error | null = null;

  readonly asyncStorage = {
    getItem: async (key: string) => this.items.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      if (this.metadataWriteError) throw this.metadataWriteError;
      this.items.set(key, value);
    },
    removeItem: async (key: string) => {
      this.items.delete(key);
    },
  };

  readonly fileStorage = {
    cacheDirectory: this.cacheDirectory,
    makeDirectoryAsync: async () => undefined,
    readAsStringAsync: async (uri: string) => {
      const contents = this.files.get(uri);
      if (contents == null) throw new Error(`No file ${uri}`);
      return contents;
    },
    writeAsStringAsync: async (uri: string, contents: string) => {
      this.files.set(uri, contents);
    },
    getInfoAsync: async (uri: string) => ({ exists: this.files.has(uri) }),
    // Deletes a file, or a folder with everything in it.
    deleteAsync: async (uri: string) => {
      for (const file of this.files.keys()) {
        if (file === uri || (uri.endsWith("/") && file.startsWith(uri))) {
          this.files.delete(file);
        }
      }
    },
  };

  /** Removes the file that holds a script, as the system does to free space. */
  evict(source: string): void {
    for (const [uri, contents] of this.files) {
      if (contents === source) this.files.delete(uri);
    }
  }
}

/** The web server that hosts the runtime. Each request is recorded. */
export class RuntimeServer {
  readonly requests: string[] = [];
  private readonly bodies = new Map<string, string>();
  private readonly held = new Map<string, Promise<void>>();

  serve(url: string, body: string): void {
    this.bodies.set(url, body);
  }

  remove(url: string): void {
    this.bodies.delete(url);
  }

  /** Keeps the answers for a URL back until the returned function runs. */
  hold(url: string): () => void {
    let release = () => {};
    this.held.set(url, new Promise((resolve) => (release = resolve)));
    return () => {
      this.held.delete(url);
      release();
    };
  }

  requestsFor(url: string): number {
    return this.requests.filter((request) => request === url).length;
  }

  readonly fetch = async (url: string, init?: { cache?: "no-store" }) => {
    this.requests.push(url);
    if (url.endsWith("manifest.json") && init?.cache !== "no-store") {
      throw new Error("The manifest must not come from the HTTP cache");
    }
    await this.held.get(url);
    const body = this.bodies.get(url);
    return {
      ok: body != null,
      status: body != null ? 200 : 404,
      json: async () => JSON.parse(body ?? "null") as unknown,
      text: async () => body ?? "",
    };
  };
}

export interface PublishedRuntime {
  version: string;
  core: string;
  drawer: string;
  chunks: Record<string, string>;
  manifest: MobileContentScriptManifest;
  urls: { core: string; drawer: string; chunk(id: string): string };
}

/** Publishes a staged sidebar runtime, as the web build does. */
export function publishRuntime(
  server: RuntimeServer,
  version: string,
  options: {
    overrides?: Record<string, unknown>;
    /** Changes one stage's hash, as a damaged upload would. */
    coreSha256?: string;
  } = {},
): PublishedRuntime {
  const base = `${ORIGIN}/sidebar-runtime/${version}`;
  const core = `core("${version}")`;
  const drawer = `drawer("${version}")`;
  const chunks: Record<string, string> = {
    "assets/entry.js": `entry("${version}")`,
    "assets/notes.js": `notes("${version}")`,
    "assets/search.js": `search("${version}")`,
  };
  const urls = {
    core: `${base}/core.js`,
    drawer: `${base}/drawer.js`,
    chunk: (id: string) => `${base}/${id}`,
  };
  server.serve(urls.core, core);
  server.serve(urls.drawer, drawer);
  for (const [id, source] of Object.entries(chunks)) {
    server.serve(urls.chunk(id), source);
  }
  const manifest = {
    enabled: true,
    protocolVersion: 3,
    version,
    stages: {
      core: {
        scriptUrl: urls.core,
        // The build writes base64; older builds wrote hex.
        sha256: options.coreSha256 ?? calculateSha256Base64(core),
      },
      drawer: {
        scriptUrl: urls.drawer,
        sha256: calculateSha256Hex(drawer).toUpperCase(),
        entryDeps: ["assets/entry.js"],
        chunks: Object.fromEntries(
          Object.entries(chunks).map(([id, source]) => [
            id,
            { scriptUrl: urls.chunk(id), sha256: calculateSha256Hex(source) },
          ]),
        ),
      },
    },
    ...options.overrides,
  } as MobileContentScriptManifest;
  server.serve(MANIFEST_URL, JSON.stringify(manifest));
  return { version, core, drawer, chunks, manifest, urls };
}

export function openCache(
  params: {
    server?: RuntimeServer;
    disk?: MemoryDisk;
    mode?: "cached" | "network-only";
    isProduction?: boolean;
    appVersion?: string;
    manifestUrl?: string;
  } = {},
) {
  const server = params.server ?? new RuntimeServer();
  const disk = params.disk ?? new MemoryDisk();
  const clock = { now: 1_000_000 };
  const errors: string[] = [];
  const base = {
    service: { fetch: server.fetch },
    errorHandling: {
      captureError: (error: unknown, options: { context?: string }) => {
        errors.push(`${options.context}: ${(error as Error).message}`);
      },
      captureMessage: () => undefined,
      setUser: () => undefined,
    },
    manifestUrl: params.manifestUrl ?? MANIFEST_URL,
    appVersion: params.appVersion ?? "2.5.0",
    isProduction: params.isProduction ?? true,
    now: () => clock.now,
  };
  const deps: MobileContentScriptBackgroundDeps =
    params.mode === "network-only"
      ? { ...base, mode: "network-only" }
      : {
          ...base,
          storage: new MobileContentScriptStorage({
            asyncStorage: disk.asyncStorage,
            sourceFileStorage: disk.fileStorage,
          }),
        };
  const cache = new MobileContentScriptBackgroundLogic(deps).remoteInterface;
  const readyVersions: string[] = [];
  const unsubscribe = cache.subscribe((version) => readyVersions.push(version));
  return { cache, server, disk, clock, errors, readyVersions, unsubscribe };
}
