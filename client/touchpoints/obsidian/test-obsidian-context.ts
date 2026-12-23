/** A runtime context without a backend, which counts its lifecycle calls. */
export function createFakeContext(onDispose?: () => void) {
  const listeners = new Set<() => void>();
  let initialized = 0;
  let cleanedUp = 0;
  let disposed = 0;

  const globalLogic = {
    state: {
      colorTheme: "dark" as "light" | "dark",
      hasAuthSession: false,
      user: null,
      contentEntities: {},
      referencesByContentEntityId: {},
    },
    plugins: {
      tags: {
        cacheTagEntities: () => undefined,
      },
    },
    initialize: async () => {
      initialized += 1;
    },
    cleanup: async () => {
      cleanedUp += 1;
    },
    applyHostColorTheme: (theme: "light" | "dark") => {
      globalLogic.state = { ...globalLogic.state, colorTheme: theme };
      for (const listener of listeners) {
        listener();
      }
    },
    addContentEntitiesToCache: () => undefined,
    replaceContentEntityCache: () => undefined,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };

  const context = {
    globalLogic,
    bgModules: {
      auth: {
        refreshIdToken: async () => null,
        completeOAuthFromCallbackUrl: async () => undefined,
        confirmAuth: async () => undefined,
      },
    },
    services: {
      logger: {
        debug: () => undefined,
        info: () => undefined,
        warn: () => undefined,
        error: () => undefined,
      },
      icons: {},
      runtimeConfig: {
        isEmulator: false,
        publicOrigin: "https://memex.garden",
        apiBaseUrl: "https://memex.garden/api/v1",
        storageBaseUrl: "https://memex.garden/api/v1/storage",
        publicImageFunctionBaseUrl: "https://memex.garden/api/v1/functions",
        mediaBaseUrl: "https://memex.garden/media",
      },
    },
    events: {},
    uiCapabilities: {},
  };

  return {
    context,
    disposeContext: () => {
      disposed += 1;
      onDispose?.();
    },
    counts: () => ({
      initialized,
      cleanedUp,
      disposed,
      listenerCount: listeners.size,
    }),
  };
}
