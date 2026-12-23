import { vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { SETTINGS_CONFIG } from "@app/common/features/users/types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import type { VideoPlayer } from "@/features/video/types";
import { YouTubeInjectionLogic } from "./youtube-injection-logic";
import { YOUTUBE_STORAGE_KEYS } from "../../types";

export const VIDEO_ID = "abcdefghijk";
export const WATCH_URL = `https://www.youtube.com/watch?v=${VIDEO_ID}`;
export const USER_ID = "user-1";

type Entity = { id: string; [key: string]: unknown };

/** A video player fake that calls its listeners when the test asks. */
export function createVideoPlayer(
  options: { url?: string; duration?: number; currentTime?: number } = {},
) {
  const listeners = {
    loadedMetadata: [] as (() => void)[],
    durationChange: [] as (() => void)[],
    timeUpdate: [] as (() => void)[],
    rateChange: [] as (() => void)[],
  };
  const media = {
    duration: options.duration ?? 200,
    currentTime: options.currentTime ?? 0,
    rate: 1,
  };
  const player = {
    media,
    listeners,
    isConnected: vi.fn(() => true),
    getDuration: vi.fn(() => media.duration),
    getCurrentTime: vi.fn((): number | undefined => media.currentTime),
    setCurrentTime: vi.fn((time: number) => {
      media.currentTime = time;
    }),
    getPlaybackRate: vi.fn(() => media.rate),
    setPlaybackRate: vi.fn((rate: number) => {
      media.rate = rate;
    }),
    setDefaultPlaybackRate: vi.fn(),
    getVideoUrl: vi.fn(() => options.url ?? WATCH_URL),
    getScreenshot: vi.fn(
      async (): Promise<{ base64: string; mimeType: string } | null> => ({
        base64: "c2hvdA==",
        mimeType: "image/png",
      }),
    ),
    getMetadata: vi.fn(() => ({ title: "Video title", channel: "Channel" })),
    onLoadedMetadata: vi.fn((callback: () => void) => {
      listeners.loadedMetadata.push(callback);
    }),
    onDurationChange: vi.fn((callback: () => void) => {
      listeners.durationChange.push(callback);
    }),
    onTimeUpdate: vi.fn((callback: () => void) => {
      listeners.timeUpdate.push(callback);
    }),
    onRateChange: vi.fn((callback: () => void) => {
      listeners.rateChange.push(callback);
    }),
    removeListeners: vi.fn(() => {
      for (const list of Object.values(listeners)) list.length = 0;
    }),
  };
  return player satisfies VideoPlayer;
}

export type FakeVideoPlayer = ReturnType<typeof createVideoPlayer>;

/**
 * A YouTube injection Logic with the real event emitter and fakes for the
 * global UI Logic, the background modules and the video service.
 */
export function createInjection(
  options: {
    viewerSourceUrl?: string;
    viewerActionBarMountPoint?: HTMLElement;
    mobile?: boolean;
    player?: FakeVideoPlayer | null;
    localSettings?: Record<string, unknown>;
    currentContentEntity?: Entity;
  } = {},
) {
  const events = new EventEmitter<ExtUIEvent>();
  const emitted: ExtUIEvent[] = [];
  events.listen((event) => {
    emitted.push(event);
  });
  const settings = structuredClone(SETTINGS_CONFIG);
  const contentEntities: Record<string, Entity> = {};
  if (options.currentContentEntity) {
    contentEntities[options.currentContentEntity.id] =
      options.currentContentEntity;
  }
  const globalState = {
    loadState: "success",
    csLoadState: "success",
    deviceInfo: options.mobile
      ? { isMobileAppWebView: true, presentation: "touch" }
      : { isMobileAppWebView: false, presentation: "pointer" },
    currentContentEntity: options.currentContentEntity?.id as
      string | undefined,
    contentEntities,
    user: { id: USER_ID } as { id: string } | null,
    activeEditorId: undefined as string | undefined,
    lastActiveEditorId: undefined as string | undefined,
  };
  const globalLogic = {
    state: globalState,
    plugins: { settings: { state: { settings } } },
    addContentEntitiesToCache: vi.fn((entities: Entity[]) => {
      for (const entity of entities) contentEntities[entity.id] = entity;
    }),
    generateImageContentId: vi.fn(async () => "image-1"),
    showFullScreenOverlay: vi.fn(),
    activateViewerContent: vi.fn(),
    saveCurrentPage: vi.fn(async () => undefined),
  };
  const localSettings: Record<string, unknown> = {
    ...options.localSettings,
  };
  const settingsModule = {
    getLocalSetting: vi.fn(async (key: string) => localSettings[key]),
    setLocalSetting: vi.fn(async (key: string, value: unknown) => {
      localSettings[key] = value;
    }),
  };
  const player =
    options.player === undefined ? createVideoPlayer() : options.player;
  const youtubeTranscripts = {
    fetchTranscript: vi.fn(
      async (): Promise<{
        transcript: { text: string; offset: number; duration: number }[];
      } | null> => ({
        transcript: [
          { text: "First words", offset: 0, duration: 20 },
          { text: "More words", offset: 20, duration: 20 },
          { text: "Last words", offset: 40, duration: 20 },
        ],
      }),
    ),
    setPagePlaybackRate: vi.fn(async (_rate: number) => undefined),
  };
  const errorEvents = { emitDetached: vi.fn() };
  const imageSupport = {
    uploadImage: vi.fn(async () => ({ success: true })),
  };
  const webExtension = {
    isRuntimeContextInvalidated: vi.fn(() => false),
    getManifestVersion: vi.fn(() => "1.0.0"),
  };
  const video = { findFirstVideoPlayer: vi.fn(async () => player) };
  const deps = {
    services: { webExtension, video },
    storage: {},
    bgModules: {
      settings: settingsModule,
      errorHandling: { events: errorEvents },
      youtubeTranscripts,
      imageSupport,
    },
    globalLogic,
    initialInputs: {
      events,
      viewerSourceUrl:
        "viewerSourceUrl" in options ? options.viewerSourceUrl : WATCH_URL,
      viewerActionBarMountPoint: options.viewerActionBarMountPoint,
    },
  };
  const logic = new YouTubeInjectionLogic(deps as never);
  return {
    logic,
    events,
    emitted,
    player,
    globalState,
    globalLogic,
    settings,
    localSettings,
    settingsModule,
    youtubeTranscripts,
    errorEvents,
    imageSupport,
    webExtension,
    video,
    eventsOfType<Type extends ExtUIEvent["type"]>(type: Type) {
      return emitted.filter(
        (event): event is Extract<ExtUIEvent, { type: Type }> =>
          event.type === type,
      );
    },
  };
}

export type TestInjection = ReturnType<typeof createInjection>;

/** Adds the desktop YouTube player and its controls to the document. */
export function addDesktopPlayer() {
  const player = document.createElement("div");
  player.id = "player";
  const leftControls = document.createElement("div");
  leftControls.className = "ytp-left-controls";
  player.append(leftControls);
  document.body.append(player);
  return { player, leftControls };
}

/** Waits until the check is true. */
export async function waitUntil(check: () => boolean) {
  await vi.waitFor(
    () => {
      if (!check()) throw new Error("The condition is not true yet");
    },
    { timeout: 3000 },
  );
}

/** Starts the Logic and waits until it has the video player. */
export async function startWithPlayer(injection: TestInjection) {
  await injection.logic.initialize();
  await waitUntil(() => injection.logic.state.hasVideoPlayer);
}

/** A promise that the test resolves or rejects. */
export function deferred<Value>() {
  let resolve!: (value: Value) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<Value>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/**
 * Replaces MutationObserver with a fake that the test fills with records.
 * The happy-dom observer keeps its listener in a WeakRef, so it can stop
 * reporting after a garbage collection. The fake does not see DOM changes by
 * itself: the test gives each record that a browser would report. It gives a
 * record only as the observe options allow.
 */
export function installMutationObserverFake() {
  const observers: {
    callback: MutationCallback;
    target: Node | null;
    options: MutationObserverInit | null;
    connected: boolean;
  }[] = [];
  class FakeMutationObserver {
    private readonly entry: (typeof observers)[number];
    constructor(callback: MutationCallback) {
      this.entry = { callback, target: null, options: null, connected: false };
      observers.push(this.entry);
    }
    observe(target: Node, options: MutationObserverInit) {
      this.entry.target = target;
      this.entry.options = options;
      this.entry.connected = true;
    }
    disconnect() {
      this.entry.connected = false;
    }
    takeRecords(): MutationRecord[] {
      return [];
    }
  }
  vi.stubGlobal("MutationObserver", FakeMutationObserver);
  return {
    connected: () => observers.filter((entry) => entry.connected),
    /** Gives a child list record to each observer that the options let see it. */
    deliver(record: {
      target: Node;
      addedNodes?: Node[];
      removedNodes?: Node[];
    }) {
      for (const entry of observers) {
        const { target, options } = entry;
        if (!entry.connected || !target || !options?.childList) {
          continue;
        }
        const isObserved =
          record.target === target ||
          (options.subtree === true && target.contains(record.target));
        if (!isObserved) {
          continue;
        }
        const mutation = {
          type: "childList",
          target: record.target,
          addedNodes: record.addedNodes ?? [],
          removedNodes: record.removedNodes ?? [],
        };
        entry.callback(
          [mutation as unknown as MutationRecord],
          {} as MutationObserver,
        );
      }
    },
  };
}

export const PLAYBACK_SPEED_KEY = YOUTUBE_STORAGE_KEYS.playbackSpeed;
export const INTERFACE_VISIBLE_KEY = YOUTUBE_STORAGE_KEYS.isInterfaceVisible;

export function clearDocument() {
  document.body.replaceChildren();
}
