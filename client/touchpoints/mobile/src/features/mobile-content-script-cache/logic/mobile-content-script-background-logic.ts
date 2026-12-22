import { Logic } from "@app/common/features/core/logic/logic";
import type { MobileContentScriptStorageInterface } from "../storage/types";
import type {
  MobileContentScriptCacheEnvelope,
  MobileContentScriptCacheListener,
  MobileContentScriptCacheMetadata,
  MobileContentScriptManifest,
  MobileContentScriptRefreshReason,
  MobileContentScriptStage,
} from "../types";
import type {
  MobileContentScriptBackgroundDeps,
  MobileContentScriptBackgroundRemoteInterface,
} from "./types";
import {
  createDirectRuntimeMetadata,
  createRuntimeMetadata,
  findReadyMetadata,
  getCachedDrawerTarget,
  getNetworkDrawerTarget,
  hasStoredSource,
  isFresh,
  matchesManifest,
  selectRuntimeMetadata,
  withCachedDrawer,
  withDrawerSource,
  type DrawerTarget,
} from "../utils/cache-metadata";
import {
  createDrawerChunkState,
  dropMemoryChunks,
  ensureChunksReady,
  joinChunkSources,
  readChunkSources,
} from "../utils/drawer-chunks";
import {
  fetchDirectScript,
  fetchCompatibleManifest,
  fetchScript,
} from "../utils/runtime-download";
import {
  createNetworkRuntimeState,
  ensureNetworkDrawerReady,
  getNetworkDrawerSource,
  getNetworkRuntime,
  refreshNetworkRuntime,
} from "../utils/network-only-runtime";
import {
  assertCompatibleUrl,
  getDirectRuntimeScriptUrl,
  isCompatibleMetadata,
} from "../utils/runtime-manifest";
import { getFirstStageManifest } from "../utils/stage-manifest";

export class MobileContentScriptBackgroundLogic extends Logic<
  MobileContentScriptBackgroundDeps,
  Record<string, never>
> {
  readonly remoteInterface: MobileContentScriptBackgroundRemoteInterface = {
    initialize: this.ensureCacheLoaded.bind(this),
    refreshIfStale: this.refreshIfStale.bind(this),
    getReadySource: this.getReadySource.bind(this),
    getReadyRuntime: this.getReadyRuntime.bind(this),
    getReadyRuntimeVersion: this.getReadyRuntimeVersion.bind(this),
    ensureStageReady: this.ensureStageReady.bind(this),
    getReadyStageSource: this.getReadyStageSource.bind(this),
    getDrawerChunksSource: this.getDrawerChunksSource.bind(this),
    subscribe: (listener) => {
      this.listeners.add(listener);
      return () => this.listeners.delete(listener);
    },
  };

  private readonly listeners = new Set<MobileContentScriptCacheListener>();
  private cacheLoadPromise: Promise<void> | null = null;
  private refreshPromise: Promise<void> | null = null;
  private envelopeWrites: Promise<void> = Promise.resolve();
  // Network-only mode has no disk, so it keeps the sources in memory.
  private readonly networkRuntime = createNetworkRuntimeState();
  // Cached mode keeps only the metadata; the source stays on disk until
  // `getReadySource` reads it for an injection.
  private readyMetadata: MobileContentScriptCacheMetadata | null = null;
  private unreadableSourceVersion: string | null = null;
  private readyRuntimeVersion: string | null = null;
  private envelope: MobileContentScriptCacheEnvelope = {};
  private drawerDownloads = new Map<string, Promise<void>>();
  // Production keeps the drawer's chunks on disk; development and
  // network-only mode have no disk cache.
  private readonly chunkState = createDrawerChunkState();

  constructor(deps: MobileContentScriptBackgroundDeps) {
    super({ deps, initialState: {} });
  }

  private async ensureCacheLoaded(): Promise<void> {
    if (this.deps.mode === "network-only") {
      return undefined;
    }
    if (!this.cacheLoadPromise) {
      this.cacheLoadPromise = this.loadInitialCache().catch((error) => {
        this.capture("initialize", error);
        throw error;
      });
    }
    return this.cacheLoadPromise;
  }

  private async refreshIfStale(
    reason: MobileContentScriptRefreshReason,
  ): Promise<void> {
    if (this.deps.mode === "network-only") {
      if (!this.refreshPromise) {
        this.refreshPromise = this.refreshNetworkOnly()
          .catch((error) => {
            this.capture("refresh-network-only", error);
            return undefined;
          })
          .finally(() => {
            this.refreshPromise = null;
          });
      }
      return this.refreshPromise;
    }

    await this.ensureCacheLoaded();
    if (
      (reason === "app-active" || reason === "page-open") &&
      isFresh(this.envelope.lastCheckedAt, (this.deps.now ?? Date.now)())
    ) {
      return;
    }
    if (!this.refreshPromise) {
      this.refreshPromise = this.refreshCached()
        .catch((error) => {
          this.capture(`refresh-if-stale:${reason}`, error);
          return undefined;
        })
        .finally(() => {
          this.refreshPromise = null;
        });
    }
    await this.refreshPromise;
  }

  private async getReadySource(): Promise<string | null> {
    return (await this.getReadyRuntime())?.source ?? null;
  }

  private async getReadyRuntime(): Promise<{
    source: string;
    version: string;
  } | null> {
    if (this.deps.mode === "network-only") {
      return getNetworkRuntime(this.networkRuntime);
    }
    await this.ensureCacheLoaded();
    let cacheChanged: boolean;
    do {
      const envelope = this.envelope;
      const readyMetadata = this.readyMetadata;
      const candidates = new Set([
        readyMetadata,
        envelope.current,
        envelope.previous,
      ]);
      cacheChanged = false;
      for (const candidate of candidates) {
        if (!candidate) continue;
        const source = await this.getCompatibleMetadataSource(candidate);
        if (
          envelope !== this.envelope ||
          readyMetadata !== this.readyMetadata
        ) {
          cacheChanged = true;
          break;
        }
        if (source) {
          this.setReadyMetadata(candidate, false);
          return { source, version: candidate.version };
        }
        if (candidate === envelope.current) {
          // The next refresh downloads the script again.
          this.unreadableSourceVersion = candidate.version;
        }
      }
    } while (cacheChanged);
    return null;
  }

  private async getReadyRuntimeVersion(): Promise<string | null> {
    if (this.deps.mode === "network-only") {
      return this.networkRuntime.manifest?.version ?? null;
    }
    await this.ensureCacheLoaded();
    if (!this.readyRuntimeVersion) {
      this.restoreReadyMetadata();
    }
    return this.readyRuntimeVersion;
  }

  /**
   * Prepares a runtime stage. `core` refreshes when `getReadySource` has no
   * source. `drawer` prepares the drawer script and its entry chunks for the
   * page's runtime version. Network-only mode keeps the sources in memory.
   */
  private async ensureStageReady(
    stage: MobileContentScriptStage,
    runtimeVersion?: string,
  ): Promise<void> {
    if (stage === "core") {
      if (!(await this.getReadySource())) {
        await this.refreshIfStale("manual");
      }
      return;
    }
    const target = await this.getDrawerTarget(runtimeVersion);
    // The drawer script and the chunks its entry requires download
    // together.
    await Promise.all([
      this.ensureDrawerScriptReady(target.version),
      ensureChunksReady(
        this.getChunkDeps(),
        target,
        target.drawer.entryDeps ?? [],
      ),
    ]);
  }

  /**
   * Makes the drawer's chunks ready on disk and reads them, in order, as one
   * script for the page's chunk registry. The website view names the ids:
   * each counts once, unknown ids fail, and the script has a size limit.
   */
  private async getDrawerChunksSource(
    requestedChunkIds: string[],
    runtimeVersion?: string,
  ): Promise<string> {
    const chunkIds = Array.from(new Set(requestedChunkIds));
    const target = await this.getDrawerTarget(runtimeVersion);
    await ensureChunksReady(this.getChunkDeps(), target, chunkIds);
    return joinChunkSources(this.getChunkDeps(), target.version, chunkIds);
  }

  private async ensureDrawerScriptReady(
    runtimeVersion: string | undefined,
  ): Promise<void> {
    if (this.deps.mode === "network-only") {
      await ensureNetworkDrawerReady(
        { service: this.deps.service, state: this.networkRuntime },
        runtimeVersion,
      );
      return;
    }
    const target = getCachedDrawerTarget(this.getStageMetadata(runtimeVersion));
    if (hasStoredSource(target.drawer)) {
      return;
    }
    const download =
      this.drawerDownloads.get(target.version) ??
      this.downloadDrawerStage(target).finally(() => {
        this.drawerDownloads.delete(target.version);
      });
    this.drawerDownloads.set(target.version, download);
    await download;
  }

  /** The drawer stage of the runtime a page runs. */
  private async getDrawerTarget(
    runtimeVersion: string | undefined,
  ): Promise<DrawerTarget> {
    if (this.deps.mode === "network-only") {
      return getNetworkDrawerTarget(
        this.networkRuntime.manifest,
        runtimeVersion,
      );
    }
    await this.ensureCacheLoaded();
    return getCachedDrawerTarget(this.getStageMetadata(runtimeVersion));
  }

  private usesMemoryChunkSources(): boolean {
    return this.deps.mode === "network-only" || !this.deps.isProduction;
  }

  private getChunkDeps() {
    return {
      service: this.deps.service,
      state: this.chunkState,
      storage: this.usesMemoryChunkSources() ? null : this.requireStorage(),
    };
  }

  /** Drops sources for runtime versions the cache no longer keeps. */
  private async releaseRuntimeSources(
    keptVersions: (string | undefined)[],
    droppedRuntime: MobileContentScriptCacheMetadata | null | undefined,
  ): Promise<void> {
    dropMemoryChunks(this.chunkState, keptVersions);
    if (
      !droppedRuntime ||
      keptVersions.includes(droppedRuntime.version) ||
      this.usesMemoryChunkSources()
    ) {
      return;
    }
    try {
      await this.requireStorage().deleteRuntimeSources(droppedRuntime);
    } catch (error) {
      this.capture("release-runtime-sources", error);
    }
  }

  /**
   * Reads the stage source and any drawer entry chunks from memory or
   * storage. Returns null if a source is missing.
   */
  private async getReadyStageSource(
    stage: MobileContentScriptStage,
    runtimeVersion?: string,
  ): Promise<string | null> {
    if (stage === "core") {
      return this.getReadySource();
    }
    const networkManifest = this.networkRuntime.manifest;
    const drawerSource = await this.getReadyDrawerScriptSource(runtimeVersion);
    if (!drawerSource || networkManifest !== this.networkRuntime.manifest) {
      return null;
    }
    // The drawer's entry chunks go first: the drawer script runs its
    // entry once it is defined, which needs them defined.
    const target = await this.getDrawerTarget(runtimeVersion);
    const entryDepSources = await readChunkSources(
      this.getChunkDeps(),
      target.version,
      target.drawer.entryDeps ?? [],
    );
    if (!entryDepSources || networkManifest !== this.networkRuntime.manifest) {
      return null;
    }
    return [...entryDepSources, drawerSource].join("\n");
  }

  private async getReadyDrawerScriptSource(
    runtimeVersion: string | undefined,
  ): Promise<string | null> {
    if (this.deps.mode === "network-only") {
      return getNetworkDrawerSource(this.networkRuntime, runtimeVersion);
    }
    await this.ensureCacheLoaded();
    const drawer = this.getStageMetadata(runtimeVersion)?.drawer;
    if (!drawer) {
      return null;
    }
    const source = await this.requireStorage().readSource(drawer);
    if (!source) {
      // The next `ensureStageReady` downloads it again.
      delete drawer.source;
      delete drawer.sourceFileUri;
    }
    return source;
  }

  private async refreshNetworkOnly(): Promise<void> {
    const version = await refreshNetworkRuntime({
      ...this.deps,
      state: this.networkRuntime,
      chunkState: this.chunkState,
    });
    if (version) {
      this.notify(version);
    }
  }

  /** The cached runtime a page runs: the given version, else the ready one. */
  private getStageMetadata(
    runtimeVersion: string | undefined,
  ): MobileContentScriptCacheMetadata | null {
    return selectRuntimeMetadata(
      [this.readyMetadata, this.envelope.current, this.envelope.previous],
      runtimeVersion,
    );
  }

  private async downloadDrawerStage(target: DrawerTarget): Promise<void> {
    const { drawer, version } = target;
    const source = await fetchScript({
      service: this.deps.service,
      stage: drawer,
    });
    await this.persistEnvelope((envelope) =>
      withDrawerSource(envelope, { version, drawer, source }),
    );
    const persisted = [this.envelope.current, this.envelope.previous].find(
      (candidate) => candidate?.version === version,
    );
    if (persisted && this.readyMetadata?.version === version) {
      this.readyMetadata = persisted;
    }
  }

  private async loadInitialCache(): Promise<void> {
    if (!this.deps.isProduction) {
      this.envelope = {};
      return;
    }
    try {
      this.envelope = await this.requireStorage().readEnvelope();
    } catch (error) {
      this.capture("load-initial-cache:storage-read", error);
      this.envelope = {};
    }
    this.restoreReadyMetadata();
  }

  private async refreshCached(): Promise<void> {
    assertCompatibleUrl(this.deps);
    const checkedAt = (this.deps.now ?? Date.now)();
    await this.refreshFromManifest(checkedAt);
    await this.persistEnvelope((envelope) => ({
      ...envelope,
      lastCheckedAt: checkedAt,
      current: envelope.current
        ? { ...envelope.current, lastCheckedAt: checkedAt }
        : envelope.current,
    }));
  }

  private async refreshFromManifest(checkedAt: number): Promise<void> {
    try {
      await this.applyManifest(
        await fetchCompatibleManifest(this.deps),
        checkedAt,
      );
    } catch (error) {
      if (this.deps.isProduction) {
        throw error;
      }
      this.capture("manifest-refresh:dev-fallback", error);
      await this.refreshFromDirectRuntimeScript(checkedAt);
    }
  }

  private async refreshFromDirectRuntimeScript(
    checkedAt: number,
  ): Promise<void> {
    const scriptUrl = getDirectRuntimeScriptUrl(this.deps.manifestUrl);
    if (!scriptUrl) {
      throw new Error("Mobile sidebar direct runtime URL is unavailable");
    }
    const current = this.envelope.current;
    if (
      !this.deps.isProduction &&
      current?.source &&
      current.scriptUrl === scriptUrl &&
      this.readyMetadata === current
    ) {
      return;
    }

    const source = await fetchDirectScript({
      service: this.deps.service,
      scriptUrl,
    });
    await this.persistEnvelope((envelope) => ({
      current: createDirectRuntimeMetadata({ scriptUrl, source, checkedAt }),
      previous: envelope.previous,
      lastCheckedAt: checkedAt,
    }));
    if (this.envelope.current) {
      this.setReadyMetadata(this.envelope.current, true);
    }
  }

  private async applyManifest(
    manifest: MobileContentScriptManifest,
    checkedAt: number,
  ): Promise<void> {
    const current = this.envelope.current;
    if (current && matchesManifest(current, manifest)) {
      if (
        !this.deps.isProduction &&
        this.readyMetadata?.version === current.version
      ) {
        return;
      }
      // The source stays on disk. Only a source that failed to read is
      // downloaded again.
      if (
        this.unreadableSourceVersion !== current.version &&
        this.isCompatibleMetadata(current) &&
        hasStoredSource(current)
      ) {
        this.setReadyMetadata(current, false);
        return;
      }
    }

    // A staged runtime downloads only its core stage here. The drawer
    // stage downloads when a page first asks for it.
    const source = await fetchScript({
      service: this.deps.service,
      stage: getFirstStageManifest(manifest),
    });
    const downloaded = createRuntimeMetadata({ manifest, source, checkedAt });
    const replacesCurrent =
      current != null && current.version !== downloaded.version;
    let droppedRuntime: MobileContentScriptCacheMetadata | null | undefined;
    await this.persistEnvelope((envelope) => {
      droppedRuntime = replacesCurrent ? envelope.previous : null;
      return {
        current: withCachedDrawer(downloaded, envelope.current),
        previous: replacesCurrent ? envelope.current : envelope.previous,
        lastCheckedAt: checkedAt,
      };
    });
    this.unreadableSourceVersion = null;
    if (this.envelope.current) {
      this.setReadyMetadata(this.envelope.current, true);
    }
    await this.releaseRuntimeSources(
      [downloaded.version, this.envelope.previous?.version],
      droppedRuntime,
    );
  }

  private restoreReadyMetadata(): void {
    const { appVersion } = this.deps;
    const metadata = findReadyMetadata(this.envelope, appVersion);
    if (metadata) {
      this.setReadyMetadata(metadata, false);
    }
  }

  private isCompatibleMetadata(
    metadata: MobileContentScriptCacheMetadata,
  ): boolean {
    return isCompatibleMetadata({ metadata, appVersion: this.deps.appVersion });
  }

  private async getCompatibleMetadataSource(
    metadata: MobileContentScriptCacheMetadata,
  ): Promise<string | null> {
    if (!this.isCompatibleMetadata(metadata)) {
      return null;
    }

    // The download checks SHA-256 when the manifest supplies a hash.
    // Storage returns null for empty sources.
    return this.requireStorage().readSource(metadata);
  }

  private persistEnvelope(
    update: (
      envelope: MobileContentScriptCacheEnvelope,
    ) => MobileContentScriptCacheEnvelope,
  ): Promise<void> {
    const write = this.envelopeWrites.then(async () => {
      const envelope = update(this.envelope);
      this.envelope = this.deps.isProduction
        ? await this.requireStorage().writeEnvelope(envelope)
        : envelope;
    });
    // Callers receive write errors; later writes still run.
    this.envelopeWrites = write.catch(() => undefined);
    return write;
  }

  private requireStorage(): MobileContentScriptStorageInterface {
    const storage = "storage" in this.deps ? this.deps.storage : undefined;
    if (!storage) {
      throw new Error("Mobile content script storage is unavailable");
    }
    return storage;
  }

  private capture(step: string, error: unknown): void {
    this.deps.errorHandling.captureError(error, {
      context: `mobile-sidebar-runtime-cache:${step}`,
      errorClass: "yellow",
    });
  }

  private setReadyMetadata(
    metadata: MobileContentScriptCacheMetadata,
    notify: boolean,
  ): void {
    const changed =
      metadata !== this.readyMetadata ||
      metadata.version !== this.readyRuntimeVersion;
    this.readyMetadata = metadata;
    this.readyRuntimeVersion = metadata.version;
    if (changed && notify) {
      this.notify(metadata.version);
    }
  }

  private notify(runtimeVersion: string): void {
    for (const listener of this.listeners) {
      listener(runtimeVersion);
    }
  }
}
