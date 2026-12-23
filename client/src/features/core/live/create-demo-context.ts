import {
  createDemoBackgroundModules,
  getDemoOwnerUserId,
} from "@/features/demo-mode/utils/background-modules";
import {
  addDemoContentEntities,
  addDemoReferences,
  mergeDemoShadowIntoGlobalState,
} from "@/features/demo-mode/utils/shadow-store";
import { DemoShadowBackgroundLogic } from "@/features/demo-mode/logic/demo-shadow-background-logic";
import { BrowserDemoPageService } from "@/features/demo-mode/services/browser-demo-page-service";
import { DemoShadowSyncService } from "@/features/demo-mode/services/demo-shadow-sync-service";
import type { PreviewLibrary } from "@/features/demo-mode/utils/preview-search";
import {
  getDemoSessionStorage,
  readDemoShadowItem,
  removeDemoShadowItem,
  writeDemoShadowItem,
} from "@/features/demo-mode/storage/demo-shadow-storage";
import { InMemoryDemoStorage } from "@/features/demo-mode/storage/in-memory-demo-storage";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import type { DemoModeConfig } from "@app/common/features/demo-mode/types";
import type { ExtUIContextType } from "@/features/core/live/ui/types";

export async function createDemoContext({
  demoMode,
  modules,
  previewLibrary,
}: {
  demoMode: DemoModeConfig;
  previewLibrary?: PreviewLibrary;
  modules: BackgroundModuleRemoteInterfaces;
}) {
  const store = new DemoShadowBackgroundLogic({
    demoMode,
    storage: previewLibrary
      ? new InMemoryDemoStorage()
      : {
          getItem: (key) => readDemoShadowItem(getDemoSessionStorage(), key),
          setItem: (key, value) =>
            writeDemoShadowItem(getDemoSessionStorage(), key, value),
          removeItem: (key) =>
            removeDemoShadowItem(getDemoSessionStorage(), key),
        },
    syncService: new DemoShadowSyncService({
      sessionId: demoMode.shadowSessionId,
    }),
  });
  await store.initialize();
  if (previewLibrary) {
    const { entities, tags } = previewLibrary;
    store.update((state) => ({
      ...state,
      tagEntities: Object.fromEntries(tags.map((tag) => [tag.id, tag])),
      tagFolders: Object.fromEntries(
        Object.entries(state.tagFolders).map(([id, folder]) => [
          id,
          {
            ...folder,
            members: tags.map(({ id }, index) => ({
              id,
              type: "tag",
              position: index + 1,
            })),
          },
        ]),
      ),
    }));
    addDemoContentEntities(
      store,
      entities.map((item) => ({
        ...item,
        user_id: getDemoOwnerUserId(demoMode),
      })),
    );
    for (const entity of entities) {
      if (entity.type === "annotation" && entity.reference_content_ids)
        addDemoReferences({
          store,
          sourceId: entity.id,
          targetIds: entity.reference_content_ids,
        });
    }
  }
  let unsubscribe: (() => void) | undefined;
  return {
    modules: createDemoBackgroundModules({
      modules,
      previewLibrary,
      demoMode,
      store,
      page: new BrowserDemoPageService(),
    }),
    connect(globalLogic: ExtUIContextType["globalLogic"]) {
      const sync = () =>
        mergeDemoShadowIntoGlobalState(globalLogic, store.getState());
      sync();
      unsubscribe?.();
      unsubscribe = store.subscribe(sync);
    },
    dispose() {
      unsubscribe?.();
      unsubscribe = undefined;
      return store.cleanup();
    },
  };
}
