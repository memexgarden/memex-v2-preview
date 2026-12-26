import { Effect } from "effect";

const RELOAD_TAB_FLAG = "reloadcurrenttabafterrefresh";

const call = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: (error) => error });

export class OnboardingStorage {
  constructor(
    private readonly deps: { storage: typeof chrome.storage.local },
  ) {}

  setReloadTabFlag(onStored: () => void): void {
    this.deps.storage.set({ [RELOAD_TAB_FLAG]: true }, onStored);
  }

  takeReloadTabFlag(): Effect.Effect<boolean, unknown> {
    const { storage } = this.deps;
    return Effect.gen(function* () {
      const result = yield* call(() => storage.get([RELOAD_TAB_FLAG]));
      if (!result[RELOAD_TAB_FLAG]) return false;
      yield* call(() => storage.remove([RELOAD_TAB_FLAG]));
      return true;
    });
  }
}
