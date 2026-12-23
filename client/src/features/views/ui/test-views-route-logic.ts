import { onTestFinished } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import type { ViewListItem } from "@app/common/features/views/types";
import type { PublicUserProfile } from "@app/common/features/users/handlers/types";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import type { ErrorHandlingBackgroundEvent } from "@/features/error-handling/logic/types";
import {
  createRpcClient,
  createRpcServer,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import type {
  ViewsRouteDependencies,
  ViewsRouteInputs,
} from "../utils/views-route-state";
import { ViewsRouteLogic } from "./views-route-logic";

type Remote = {
  search?: Partial<BackgroundModuleRemoteInterfaces["search"]>;
  libraryResources?: Partial<
    BackgroundModuleRemoteInterfaces["libraryResources"]
  >;
  userProfile?: Partial<BackgroundModuleRemoteInterfaces["userProfile"]>;
};

/** A View that the user owns, without sharing. */
export function buildView(
  id: string,
  overrides: Partial<ViewListItem> = {},
): ViewListItem {
  return {
    id,
    userId: "user-1",
    title: `View ${id}`,
    description: `About ${id}`,
    favicon: "📚",
    scope: {
      version: 1,
      expression: { type: "library" },
      defaults: { sortBy: "date-desc" },
    },
    aiFilters: [],
    revision: 1,
    createdAt: "2026-12-20T08:00:00.000Z",
    updatedAt: "2026-12-20T08:00:00.000Z",
    accessRole: "owner",
    ...overrides,
  };
}

/**
 * A ViewsRouteLogic with fake readers. Its background modules are the
 * `remote` functions over an RPC transport; `views` is what `listViews`
 * returns. `capturedErrors`, `emitted`, `copied`, `cachedProfiles` and
 * `cachedViews` record what the Logic sends out. The test opens the
 * confirmation dialog with `logic.plugins.confirmation`.
 */
export async function setupViewsRouteLogicTest(options?: {
  views?: ViewListItem[];
  /** Views that the reader cache already loaded. */
  readerViews?: ViewListItem[];
  remote?: Remote;
  user?: { id: string; name?: string | null } | null;
  publicUserProfilesById?: Record<string, PublicUserProfile>;
  hydrateCurrentUserPublicProfile?: () => Promise<PublicUserProfile | null>;
  copyText?: (text: string) => Promise<void>;
  inputs?: ViewsRouteInputs;
}) {
  const capturedErrors: ErrorHandlingBackgroundEvent[] = [];
  const errorHandlingEvents = new EventEmitter<ErrorHandlingBackgroundEvent>();
  errorHandlingEvents.listen((event) => {
    capturedErrors.push(event);
  });
  const remote: Record<string, object> = {
    ...options?.remote,
    search: {
      listViews: async () => ({ views: options?.views ?? [], tagEntities: [] }),
      ...options?.remote?.search,
    },
  };
  const rpcTransport = new DirectRpcTransport();
  const disposeRpcServer = createRpcServer(
    rpcTransport,
    Object.fromEntries(
      ["errorHandling", "libraryResources", "userProfile", "search"].map(
        (name) => [
          name,
          {
            events:
              name === "errorHandling"
                ? errorHandlingEvents
                : new EventEmitter<unknown>(),
            remoteInterface: remote[name] ?? {},
          },
        ],
      ),
    ),
  );
  const bgModules =
    createRpcClient<BackgroundModuleRemoteInterfaces>(rpcTransport);

  const emitted: ExtUIEvent[] = [];
  const copied: string[] = [];
  const cachedProfiles: PublicUserProfile[] = [];
  const cachedViews: ViewListItem[][] = [];
  const logger = new MemoryLoggerService();
  const user = options?.user === undefined ? { id: "user-1" } : options.user;
  const deps = {
    services: {
      logger,
      clipboard: {
        copyText:
          options?.copyText ??
          (async (text: string) => {
            copied.push(text);
          }),
      },
    },
    bgModules,
    storage: {},
    globalReader: {
      state: {
        user,
        publicUserProfilesById: options?.publicUserProfilesById ?? {},
      },
      cachePublicUserProfiles: (profiles: PublicUserProfile[]) => {
        cachedProfiles.push(...profiles);
      },
      cachePublicUserProfile: (profile: PublicUserProfile) => {
        cachedProfiles.push(profile);
      },
      hydrateCurrentUserPublicProfile: options?.hydrateCurrentUserPublicProfile,
    },
    viewsReader: {
      state: options?.readerViews
        ? { loadState: "success", views: options.readerViews }
        : { loadState: "pristine", views: [] },
      setCachedViews: (views: ViewListItem[]) => {
        cachedViews.push(views);
      },
    },
    events: {
      emitDetached: (event: ExtUIEvent) => {
        emitted.push(event);
      },
    },
  } as unknown as ViewsRouteDependencies;
  const logic = new ViewsRouteLogic({
    ...deps,
    initialInputs: options?.inputs,
  });
  await logic.initialize();
  logic.plugins.confirmation.mountDialog();

  onTestFinished(async () => {
    await logic.cleanup();
    disposeRpcServer();
    rpcTransport.destroy();
  });

  return {
    logic,
    globalReader: deps.globalReader,
    capturedErrors,
    emitted,
    copied,
    cachedProfiles,
    cachedViews,
    logger,
  };
}
