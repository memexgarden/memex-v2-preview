import type { MobileContentScriptServiceInterface } from "../services/types";
import type { MobileContentScriptStorageInterface } from "../storage/types";
import type { DrawerTarget } from "./cache-metadata";
import { fetchScript } from "./runtime-download";

/** The largest chunk script one page helper request gets, in UTF-16 units. */
const MOBILE_SIDEBAR_CHUNKS_MAX_SOURCE_LENGTH = 32 * 1024 * 1024;

/** The chunk state of one cache Logic, keyed by version and chunk id. */
export interface DrawerChunkState {
  downloads: Map<string, Promise<void>>;
  memorySources: Map<string, string>;
  unreadableKeys: Set<string>;
}

interface ReadChunkDeps {
  state: Pick<DrawerChunkState, "memorySources" | "unreadableKeys">;
  /** Null in development and network-only mode, which keep no chunk on disk. */
  storage: Pick<MobileContentScriptStorageInterface, "readChunkSource"> | null;
}

interface LoadChunkDeps {
  state: DrawerChunkState;
  service: MobileContentScriptServiceInterface;
  /** Null in development and network-only mode, which keep no chunk on disk. */
  storage: Pick<
    MobileContentScriptStorageInterface,
    "hasChunkSource" | "writeChunkSource"
  > | null;
}

export function createDrawerChunkState(): DrawerChunkState {
  return {
    downloads: new Map(),
    memorySources: new Map(),
    unreadableKeys: new Set(),
  };
}

function getChunkKey(version: string, chunkId: string): string {
  return `${version}\n${chunkId}`;
}

function getChunkVersion(chunkKey: string): string {
  return chunkKey.slice(0, chunkKey.indexOf("\n"));
}

export async function ensureChunksReady(
  deps: LoadChunkDeps,
  target: DrawerTarget,
  chunkIds: string[],
): Promise<void> {
  await Promise.all(
    chunkIds.map((chunkId) => ensureChunkReady(deps, target, chunkId)),
  );
}

async function ensureChunkReady(
  deps: LoadChunkDeps,
  target: DrawerTarget,
  chunkId: string,
): Promise<void> {
  const { service, state, storage } = deps;
  // The page names the chunk ids: only the manifest's own keys count.
  const chunks = target.drawer.chunks;
  const chunk =
    chunks && Object.prototype.hasOwnProperty.call(chunks, chunkId)
      ? chunks[chunkId]
      : undefined;
  if (!chunk) {
    throw new Error(
      `Mobile sidebar runtime ${target.version} has no chunk ${chunkId}`,
    );
  }
  const key = getChunkKey(target.version, chunkId);
  const isReady = !storage
    ? state.memorySources.has(key)
    : !state.unreadableKeys.has(key) &&
      (await storage.hasChunkSource({ version: target.version, chunkId }));
  if (isReady) {
    return;
  }
  const download =
    state.downloads.get(key) ??
    (async () => {
      const source = await fetchScript({ service, stage: chunk });
      if (!storage) {
        state.memorySources.set(key, source);
      } else {
        await storage.writeChunkSource(
          { version: target.version, chunkId },
          source,
        );
      }
      state.unreadableKeys.delete(key);
    })().finally(() => {
      state.downloads.delete(key);
    });
  state.downloads.set(key, download);
  await download;
}

/** Reads chunks in order, or null when one is missing. */
export async function readChunkSources(
  deps: ReadChunkDeps,
  version: string,
  chunkIds: string[],
): Promise<string[] | null> {
  const sources = await Promise.all(
    chunkIds.map((chunkId) => readChunkSource(deps, version, chunkId)),
  );
  return sources.every((source): source is string => source != null)
    ? sources
    : null;
}

async function readChunkSource(
  deps: ReadChunkDeps,
  version: string,
  chunkId: string,
): Promise<string | null> {
  const { state, storage } = deps;
  const key = getChunkKey(version, chunkId);
  const source = !storage
    ? (state.memorySources.get(key) ?? null)
    : await storage.readChunkSource({ version, chunkId });
  if (!source) {
    // The next load downloads it again.
    state.unreadableKeys.add(key);
    state.memorySources.delete(key);
  }
  return source;
}

/** Reads ready chunks, in order, as one script of a limited size. */
export async function joinChunkSources(
  deps: ReadChunkDeps,
  version: string,
  chunkIds: string[],
): Promise<string> {
  const sources: string[] = [];
  let length = 0;
  for (const chunkId of chunkIds) {
    const source = await readChunkSource(deps, version, chunkId);
    if (!source) {
      throw new Error("Mobile sidebar drawer chunk source unavailable");
    }
    length += source.length + (sources.length > 0 ? 1 : 0);
    if (length > MOBILE_SIDEBAR_CHUNKS_MAX_SOURCE_LENGTH) {
      throw new Error("Mobile sidebar drawer chunks are too large");
    }
    sources.push(source);
  }
  return sources.join("\n");
}

/** Drops the chunks in memory of versions that the cache no longer keeps. */
export function dropMemoryChunks(
  state: Pick<DrawerChunkState, "memorySources">,
  keptVersions: (string | undefined)[],
): void {
  for (const key of Array.from(state.memorySources.keys())) {
    if (!keptVersions.includes(getChunkVersion(key))) {
      state.memorySources.delete(key);
    }
  }
}
