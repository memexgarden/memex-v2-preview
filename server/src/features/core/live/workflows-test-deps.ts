import type { BackendWorkflows } from "./workflows";
import type { BackendLogicDeps, FunctionHandlerDeps } from "../handlers/types";
import { createTestBackendWorkflows } from "../tests/test-workflows";

type ModuleFakes = Record<string, object>;

// A method that a test does not provide must not answer in silence, so a call
// that the wiring sends to the wrong Service or Storage fails the test.
function strictModule(path: string, fakes: object): object {
  return new Proxy(fakes, {
    get(target, key) {
      if (Reflect.has(target, key)) return Reflect.get(target, key);
      if (typeof key === "symbol" || key === "then") return undefined;
      return () => {
        throw new Error(`Unexpected call to ${path}.${key}`);
      };
    },
  });
}

function strictModules(group: string, modules: ModuleFakes): object {
  const created = new Map<string, object>();
  return new Proxy(modules, {
    get(target, key) {
      if (typeof key === "symbol") return undefined;
      const existing = created.get(key);
      if (existing) return existing;
      const module = strictModule(`${group}.${key}`, target[key] ?? {});
      created.set(key, module);
      return module;
    },
  });
}

export type FakeBackend = {
  deps: BackendLogicDeps;
  workflows: BackendWorkflows;
  /** The dependencies of one request, as a transport passes them. */
  request(
    overrides?: Partial<FunctionHandlerDeps>,
  ): FunctionHandlerDeps & { userId: string | null };
};

/** Builds the workflows on in-memory Services and Storage, without a database. */
export function createFakeBackend({
  storage = {},
  services = {},
  options,
}: {
  storage?: ModuleFakes;
  services?: ModuleFakes;
  options?: Omit<
    Parameters<typeof createTestBackendWorkflows>[0],
    keyof BackendLogicDeps
  >;
} = {}): FakeBackend {
  const deps: BackendLogicDeps = {
    db: strictModule("db", {}) as BackendLogicDeps["db"],
    storage: strictModules("storage", storage) as BackendLogicDeps["storage"],
    services: strictModules(
      "services",
      services,
    ) as BackendLogicDeps["services"],
    getServerTimestamp: () => 1_790_000_000_000,
  };
  const workflows = createTestBackendWorkflows({ ...deps, ...options });
  return {
    deps,
    workflows,
    request: (overrides) => ({
      ...deps,
      ...workflows,
      getApiUrl: () => "http://api.test",
      request: new Request("http://api.test/functions/v1/test"),
      userId: "user-1",
      ...overrides,
    }),
  };
}
