const RELOAD_TAB_FLAG = "reloadcurrenttabafterrefresh";

export class OnboardingStorage {
  constructor(
    private readonly deps: { storage: typeof chrome.storage.local },
  ) {}

  setReloadTabFlag(onStored: () => void): void {
    this.deps.storage.set({ [RELOAD_TAB_FLAG]: true }, onStored);
  }

  async takeReloadTabFlag(): Promise<boolean> {
    const result = await this.deps.storage.get([RELOAD_TAB_FLAG]);
    if (result[RELOAD_TAB_FLAG]) {
      await this.deps.storage.remove([RELOAD_TAB_FLAG]);
      return true;
    }
    return false;
  }
}
